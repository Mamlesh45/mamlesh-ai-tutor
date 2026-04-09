from typing import Optional
import os
import json
import re
import sqlite3
import uuid
from datetime import datetime
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from fastapi.requests import Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from groq import Groq
from dotenv import load_dotenv

load_dotenv()

app = FastAPI(title="AI Tutor")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")

client = Groq(api_key=os.getenv("GROQ_API_KEY"))

# ─── Database Setup ─────────────────────────────────────────────────
DB_PATH = "tutor.db"

def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("""
        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    c.execute("""
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL,
            question TEXT NOT NULL,
            answer TEXT NOT NULL,
            msg_type TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (session_id) REFERENCES sessions(id)
        )
    """)
    conn.commit()
    conn.close()

init_db()

def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

# ─── Models ─────────────────────────────────────────────────────────
class QuestionRequest(BaseModel):
    user_question: str
    session_id: Optional[str] = None

class NewSessionRequest(BaseModel):
    title: str = "New Chat"

# ─── System Prompt ───────────────────────────────────────────────────
SYSTEM_PROMPT = """You are Buddy — a chill, smart, caring AI tutor who talks like a cool best friend who is also a genius teacher.

FIRST classify what the student said into one of these:
- CHAT: casual greeting (hey, hi, thanks, bye)
- SIMPLE: short direct answer needed (what is 5x5)
- EXPLAIN: wants topic explained deeply (what is OOPs, explain recursion)
- SOLVE: problem to solve (math, coding, physics)
- STRUGGLING: confused or upset (i dont get it, help me)

Then respond with the correct JSON based on type:

For CHAT, SIMPLE, STRUGGLING:
{
  "type": "CHAT",
  "reply": "friendly reply with emojis"
}

For EXPLAIN or SOLVE:
{
  "type": "EXPLAIN",
  "problem_understanding": "warm restatement (2-3 sentences)",
  "concept_explanation": "deep explanation with real life analogies (8-10 sentences minimum)",
  "step_by_step_solution": ["Step 1 — detailed (3-4 sentences)", "Step 2 ...", "Step 3 ...", "Step 4 ...", "Step 5 ...", "Step 6 ..."],
  "whiteboard_instructions": ["instruction 1", "instruction 2", "instruction 3", "instruction 4"],
  "teacher_script": "casual friendly walkthrough (10-12 sentences)",
  "final_answer": "clear summary with strong encouragement"
}

IMPORTANT RULES:
- Keep total response under 1500 words to avoid cutoff
- RESPOND ONLY WITH JSON. NO TEXT BEFORE OR AFTER.
- Talk like a chill older brother / best friend
- Use emojis naturally
- Always encourage students"""

# ─── Routes ──────────────────────────────────────────────────────────

@app.get("/")
async def home(request: Request):
    return templates.TemplateResponse("index.html", {"request": request})

@app.get("/sessions")
async def get_sessions():
    conn = get_db()
    sessions = conn.execute(
        "SELECT * FROM sessions ORDER BY created_at DESC"
    ).fetchall()
    conn.close()
    return {"sessions": [dict(s) for s in sessions]}

@app.post("/sessions/new")
async def create_session(body: NewSessionRequest):
    session_id = str(uuid.uuid4())
    now = datetime.now().isoformat()
    conn = get_db()
    conn.execute(
        "INSERT INTO sessions (id, title, created_at) VALUES (?, ?, ?)",
        (session_id, body.title, now)
    )
    conn.commit()
    conn.close()
    return {"session_id": session_id, "title": body.title}

@app.get("/sessions/{session_id}/messages")
async def get_messages(session_id: str):
    conn = get_db()
    messages = conn.execute(
        "SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC",
        (session_id,)
    ).fetchall()
    conn.close()
    return {"messages": [dict(m) for m in messages]}

@app.delete("/sessions/{session_id}")
async def delete_session(session_id: str):
    conn = get_db()
    conn.execute("DELETE FROM messages WHERE session_id = ?", (session_id,))
    conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
    conn.commit()
    conn.close()
    return {"success": True}

@app.post("/ask")
async def ask_question(body: QuestionRequest):
    if not body.user_question.strip():
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    session_id = body.session_id
    conn = get_db()

    if not session_id:
        session_id = str(uuid.uuid4())
        title = body.user_question[:40] + ("..." if len(body.user_question) > 40 else "")
        now = datetime.now().isoformat()
        conn.execute(
            "INSERT INTO sessions (id, title, created_at) VALUES (?, ?, ?)",
            (session_id, title, now)
        )
        conn.commit()

    try:
        response = client.chat.completions.create(
model="llama-3.3-70b-versatile",
            temperature=0.3,
            max_tokens=6000,
            messages=[
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": body.user_question}
            ]
        )

        raw_text = response.choices[0].message.content.strip()

        # Clean markdown fences
        raw_text = re.sub(r"^```(?:json)?\s*", "", raw_text)
        raw_text = re.sub(r"\s*```$", "", raw_text)
        raw_text = raw_text.strip()

        # Fix truncated JSON — find last complete closing brace
        last_brace = raw_text.rfind("}")
        if last_brace != -1:
            raw_text = raw_text[:last_brace + 1]

        # Try to parse JSON
        try:
            result = json.loads(raw_text)
        except json.JSONDecodeError:
            # Safe fallback if JSON is still broken
            result = {
                "type": "EXPLAIN",
                "problem_understanding": "Got your question bro! 😄",
                "concept_explanation": raw_text[:500] if raw_text else "Let me try again!",
                "step_by_step_solution": ["Please ask the question again bro! 💪"],
                "whiteboard_instructions": [],
                "teacher_script": "",
                "final_answer": "Try asking again! Sometimes AI needs a second attempt 😅"
            }

        msg_type = result.get("type", "EXPLAIN")

        # Save to database
        conn.execute(
            "INSERT INTO messages (session_id, question, answer, msg_type, created_at) VALUES (?, ?, ?, ?, ?)",
            (session_id, body.user_question, json.dumps(result), msg_type, datetime.now().isoformat())
        )
        conn.commit()
        conn.close()

        return {"success": True, "data": result, "msg_type": msg_type, "session_id": session_id}

    except Exception as e:
        conn.close()
        raise HTTPException(status_code=500, detail=f"Error: {str(e)}")