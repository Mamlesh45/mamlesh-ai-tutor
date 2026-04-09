// ── State ─────────────────────────────────────────────────
let currentSessionId = null;
let isLoading = false;

// ── DOM ───────────────────────────────────────────────────
const questionInput     = document.getElementById('questionInput');
const sendBtn           = document.getElementById('sendBtn');
const sendIcon          = document.getElementById('sendIcon');
const chatArea          = document.getElementById('chatArea');
const messagesContainer = document.getElementById('messagesContainer');
const welcomeScreen     = document.getElementById('welcomeScreen');
const sessionsList      = document.getElementById('sessionsList');
const topbarTitle       = document.getElementById('topbarTitle');
const sidebar           = document.getElementById('sidebar');

window.addEventListener('DOMContentLoaded', () => { loadSessions(); });

function toggleSidebar() { sidebar.classList.toggle('collapsed'); }

async function loadSessions() {
  try {
    const res = await fetch('/sessions');
    const json = await res.json();
    renderSessions(json.sessions);
  } catch (e) { console.error('Failed to load sessions', e); }
}

function renderSessions(sessions) {
  if (!sessions || sessions.length === 0) {
    sessionsList.innerHTML = `<div class="no-sessions">No chats yet 😊<br>Ask Buddy anything!</div>`;
    return;
  }
  sessionsList.innerHTML = '';
  sessions.forEach(s => {
    const item = document.createElement('div');
    item.className = 'session-item' + (s.id === currentSessionId ? ' active' : '');
    item.dataset.id = s.id;
    item.innerHTML = `
      <span class="session-title" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</span>
      <button class="session-delete" onclick="deleteSession(event, '${s.id}')" title="Delete">🗑</button>
    `;
    item.addEventListener('click', () => loadSession(s.id, s.title));
    sessionsList.appendChild(item);
  });
}

async function loadSession(sessionId, title) {
  currentSessionId = sessionId;
  topbarTitle.textContent = title;
  document.querySelectorAll('.session-item').forEach(el => {
    el.classList.toggle('active', el.dataset.id === sessionId);
  });
  messagesContainer.innerHTML = '';
  welcomeScreen.style.display = 'none';
  try {
    const res = await fetch(`/sessions/${sessionId}/messages`);
    const json = await res.json();
    json.messages.forEach(msg => {
      const answer = JSON.parse(msg.answer);
      appendMessageGroup(msg.question, answer, msg.msg_type);
    });
    scrollToBottom();
  } catch (e) { console.error('Failed to load messages', e); }
}

function startNewChat() {
  currentSessionId = null;
  messagesContainer.innerHTML = '';
  welcomeScreen.style.display = 'flex';
  topbarTitle.textContent = 'Ask Buddy Anything 😄';
  document.querySelectorAll('.session-item').forEach(el => el.classList.remove('active'));
  questionInput.focus();
}

async function deleteSession(event, sessionId) {
  event.stopPropagation();
  if (!confirm('Delete this chat?')) return;
  try {
    await fetch(`/sessions/${sessionId}`, { method: 'DELETE' });
    if (currentSessionId === sessionId) startNewChat();
    loadSessions();
  } catch (e) { console.error('Failed to delete session', e); }
}

async function askQuestion() {
  const question = questionInput.value.trim();
  if (!question || isLoading) return;

  isLoading = true;
  sendBtn.disabled = true;
  sendIcon.textContent = '⏳';
  welcomeScreen.style.display = 'none';
  appendUserBubble(question);
  const typingEl = appendTypingIndicator();
  questionInput.value = '';
  questionInput.style.height = 'auto';
  scrollToBottom();

  try {
    const res = await fetch('/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_question: question, session_id: currentSessionId })
    });

    const json = await res.json();
    if (document.body.contains(typingEl)) typingEl.remove();

    if (!res.ok) throw new Error(String(json.detail || 'Server error. Try again bro!'));
    if (!json.success) throw new Error(String(json.detail || 'Something went wrong!'));

    if (!currentSessionId) {
      currentSessionId = json.session_id;
      await loadSessions();
      document.querySelectorAll('.session-item').forEach(el => {
        el.classList.toggle('active', el.dataset.id === currentSessionId);
      });
    }

    appendBuddyResponse(json.data, json.msg_type);
    scrollToBottom();

  } catch (err) {
    if (document.body.contains(typingEl)) typingEl.remove();
    const errMsg = typeof err === 'string' ? err : (err && err.message ? String(err.message) : 'Something went wrong bro! 😅');
    appendErrorBubble(errMsg);
  } finally {
    isLoading = false;
    sendBtn.disabled = false;
    sendIcon.textContent = '↑';
    scrollToBottom();
  }
}

function appendUserBubble(question) {
  const group = document.createElement('div');
  group.className = 'message-group';
  group.innerHTML = `<div class="user-bubble">${escapeHtml(question)}</div>`;
  messagesContainer.appendChild(group);
  return group;
}

function appendMessageGroup(question, answer, msgType) {
  const group = document.createElement('div');
  group.className = 'message-group';
  group.innerHTML = `<div class="user-bubble">${escapeHtml(question)}</div>` + buildBuddyHtml(answer, msgType);
  messagesContainer.appendChild(group);
}

function appendBuddyResponse(data, msgType) {
  const groups = messagesContainer.querySelectorAll('.message-group');
  const lastGroup = groups[groups.length - 1];
  if (lastGroup) lastGroup.insertAdjacentHTML('beforeend', buildBuddyHtml(data, msgType));
}

function buildBuddyHtml(data, msgType) {
  const labelHtml = `
    <div class="buddy-label">
      <div class="buddy-avatar">✦</div>
      <span class="buddy-name">Buddy</span>
    </div>`;

  let cardsHtml = '';

  if (msgType === 'CHAT' || msgType === 'SIMPLE' || msgType === 'STRUGGLING') {
    cardsHtml = `<div class="response-card card-simple">${escapeHtml(data.reply || 'Hey bro! 😄')}</div>`;
  }

  if (msgType === 'EXPLAIN' || msgType === 'SOLVE') {
    if (data.problem_understanding)
      cardsHtml += buildCard('card-understanding', '🔍', 'Understanding', `<p class="card-content">${escapeHtml(data.problem_understanding)}</p>`);
    if (data.concept_explanation)
      cardsHtml += buildCard('card-concept', '💡', 'Concept', `<p class="card-content">${escapeHtml(data.concept_explanation)}</p>`);
    if (data.step_by_step_solution && data.step_by_step_solution.length > 0) {
      const stepsHtml = data.step_by_step_solution.map(s => `<li>${escapeHtml(s)}</li>`).join('');
      cardsHtml += buildCard('card-steps', '📋', 'Step-by-Step', `<ol class="steps-ol">${stepsHtml}</ol>`);
    }
    if (data.whiteboard_instructions && data.whiteboard_instructions.length > 0) {
      const wbHtml = data.whiteboard_instructions.map(i => `<li>${escapeHtml(i)}</li>`).join('');
      cardsHtml += buildCard('card-whiteboard', '🖊️', 'Whiteboard', `<ul class="wb-ul">${wbHtml}</ul>`);
    }
    if (data.teacher_script && data.teacher_script.trim())
      cardsHtml += buildCard('card-script', '🎙️', "Buddy's Script", `<div class="teacher-blockquote">${escapeHtml(data.teacher_script)}</div>`);
    if (data.final_answer && data.final_answer.trim())
      cardsHtml += buildCard('card-answer', '✅', 'Final Answer', `<p class="card-content">${escapeHtml(data.final_answer)}</p>`);
  }

  return `<div class="buddy-response">${labelHtml}${cardsHtml}</div>`;
}

function buildCard(cls, icon, label, contentHtml) {
  return `<div class="response-card ${cls}"><div class="card-label"><span class="card-label-icon">${icon}</span><span class="card-label-text">${label}</span></div>${contentHtml}</div>`;
}

function appendTypingIndicator() {
  const el = document.createElement('div');
  el.className = 'typing-indicator';
  el.innerHTML = `<div class="buddy-avatar" style="width:28px;height:28px;background:var(--amber-dim);border:1px solid rgba(240,165,0,0.3);border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:0.8rem;color:var(--amber);">✦</div><div class="typing-dot"></div><div class="typing-dot"></div><div class="typing-dot"></div>`;
  messagesContainer.appendChild(el);
  return el;
}

function appendErrorBubble(msg) {
  const el = document.createElement('div');
  el.style.cssText = 'background:#2a1515;border:1px solid rgba(248,113,113,0.3);border-radius:12px;padding:14px 16px;color:#f87171;font-size:0.9rem;margin-top:8px;';
  el.textContent = '⚠️ ' + String(msg);
  messagesContainer.appendChild(el);
}

function useChip(text) { questionInput.value = text; askQuestion(); }
function scrollToBottom() { chatArea.scrollTop = chatArea.scrollHeight; }
function autoResize(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 160) + 'px'; }

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '<br>');
}

questionInput.addEventListener('keydown', function(e) {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); askQuestion(); }
});
