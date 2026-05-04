/* ==================== ZERRALINK APP ENGINE ==================== */

// ---------- STORAGE SERVICE (IndexedDB + localStorage) ----------
const storageService = {
  _db: null,
  async openDB() {
    try {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open('zerralink', 1);
        request.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('media')) {
            db.createObjectStore('media', { keyPath: 'id' });
          }
        };
        request.onsuccess = (e) => { this._db = e.target.result; resolve(); };
        request.onerror = () => reject('IndexedDB not available');
      });
    } catch (err) {
      console.warn('IndexedDB error (media storage disabled):', err);
    }
  },
  async saveMedia(id, blob) {
    if (!this._db) return;
    try {
      const tx = this._db.transaction('media', 'readwrite');
      tx.objectStore('media').put({ id, blob });
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject; });
    } catch (e) { /* ignore */ }
  },
  async getMedia(id) {
    if (!this._db) return null;
    try {
      const tx = this._db.transaction('media', 'readonly');
      const req = tx.objectStore('media').get(id);
      return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result ? req.result.blob : null);
        req.onerror = reject;
      });
    } catch (e) { return null; }
  },
  saveToLS(key, data) { localStorage.setItem(key, JSON.stringify(data)); },
  getFromLS(key) { return JSON.parse(localStorage.getItem(key) || 'null'); },
};

// ---------- AUTH SERVICE ----------
const authService = {
  getUsers() { return storageService.getFromLS('zerra_users') || []; },
  saveUsers(users) { storageService.saveToLS('zerra_users', users); },
  getCurrentUser() { return storageService.getFromLS('zerra_currentUser'); },
  setCurrentUser(user) { storageService.saveToLS('zerra_currentUser', user); },
  signup(name, username, password) {
    const users = this.getUsers();
    if (users.find(u => u.username === username)) return { error: 'Username already taken' };
    const newUser = {
      id: crypto.randomUUID(),
      name, username, password,
      bio: '', profilePic: null, createdAt: Date.now()
    };
    users.push(newUser);
    this.saveUsers(users);
    return { user: newUser };
  },
  login(username, password) {
    const user = this.getUsers().find(u => u.username === username && u.password === password);
    return user ? { user } : { error: 'Invalid username or password' };
  },
};

// ---------- CHAT & MESSAGES SERVICE ----------
const chatService = {
  getChats() { return storageService.getFromLS('zerra_chats') || []; },
  saveChats(chats) { storageService.saveToLS('zerra_chats', chats); },
  getMessages(chatId) { return storageService.getFromLS(`msg_${chatId}`) || []; },
  saveMessages(chatId, msgs) { storageService.saveToLS(`msg_${chatId}`, msgs); },
  createOrGetChat(user1, user2) {
    const chats = this.getChats();
    const existing = chats.find(c =>
      (c.user1 === user1 && c.user2 === user2) || (c.user1 === user2 && c.user2 === user1)
    );
    if (existing) return existing;
    const newChat = { id: crypto.randomUUID(), user1, user2, lastActivity: Date.now() };
    chats.push(newChat);
    this.saveChats(chats);
    return newChat;
  },
  addMessage(chatId, msg) {
    const msgs = this.getMessages(chatId);
    msgs.push(msg);
    this.saveMessages(chatId, msgs);
    const chats = this.getChats();
    const chat = chats.find(c => c.id === chatId);
    if (chat) { chat.lastActivity = Date.now(); this.saveChats(chats); }
  },
};

// ---------- STATUS SERVICE ----------
const statusService = {
  getStatuses() { return storageService.getFromLS('zerra_statuses') || []; },
  saveStatuses(data) { storageService.saveToLS('zerra_statuses', data); },
  addStatus(userId, type, content) {
    const statuses = this.getStatuses();
    statuses.push({ id: crypto.randomUUID(), userId, type, content, timestamp: Date.now() });
    this.saveStatuses(statuses);
  },
  cleanExpired() {
    const now = Date.now();
    const statuses = this.getStatuses().filter(s => now - s.timestamp < 86400000);
    this.saveStatuses(statuses);
    return statuses;
  }
};

// ---------- BROADCAST CHANNEL ----------
const channel = new BroadcastChannel('zerralink');
channel.onmessage = (event) => {
  if (event.data && event.data.type === 'MESSAGE') {
    handleIncomingMessage(event.data.payload);
  }
};

function broadcastMessage(payload) {
  channel.postMessage({ type: 'MESSAGE', payload });
}

// ---------- GLOBAL STATE ----------
let currentUser = null;
let activeChatId = null;
let selectedView = 'chats';

// ---------- INIT ----------
document.addEventListener('DOMContentLoaded', async () => {
  try {
    await storageService.openDB();
  } catch (err) {
    console.warn('Could not open IndexedDB, media features limited.');
  }
  const savedUser = authService.getCurrentUser();
  if (savedUser) {
    currentUser = savedUser;
    showApp();
  } else {
    showAuth();
  }
  attachEventListeners();
});

// ---------- UI HELPERS ----------
function showAuth() {
  document.getElementById('auth-container').style.display = 'flex';
  document.getElementById('app-container').style.display = 'none';
}

function showApp() {
  document.getElementById('auth-container').style.display = 'none';
  document.getElementById('app-container').style.display = 'flex';
  renderSidebarUser();
  navigateTo('chats');
  const fabMenu = document.getElementById('fab-menu');
  if (fabMenu) fabMenu.style.display = 'none';
}

function renderSidebarUser() {
  document.getElementById('sidebar-username').textContent = currentUser.name;
  const avatar = document.getElementById('sidebar-avatar');
  if (currentUser.profilePic) {
    avatar.style.backgroundImage = `url(${currentUser.profilePic})`;
    avatar.style.backgroundSize = 'cover';
    avatar.style.backgroundPosition = 'center';
    avatar.textContent = '';
  } else {
    avatar.style.backgroundImage = '';
    avatar.textContent = currentUser.name.charAt(0).toUpperCase();
  }
}

function navigateTo(view) {
  document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
  const navBtn = document.querySelector(`.nav-item[data-view="${view}"]`);
  if (navBtn) navBtn.classList.add('active');
  selectedView = view;

  document.getElementById('chat-view').style.display = 'none';
  document.getElementById('status-view').style.display = 'none';
  document.getElementById('discover-view').style.display = 'none';
  document.getElementById('empty-state').style.display = 'none';
  document.getElementById('settings-view').style.display = 'none';

  if (view === 'chats') {
    renderChatList();
    if (!activeChatId) {
      document.getElementById('empty-state').style.display = 'flex';
    } else {
      document.getElementById('chat-view').style.display = 'flex';
    }
  } else if (view === 'status') {
    renderStatusList();
    document.getElementById('status-view').style.display = 'block';
  } else if (view === 'discover') {
    renderDiscoverList();
    document.getElementById('discover-view').style.display = 'block';
  }
}

// ---------- RENDER CHAT LIST ----------
function renderChatList() {
  const sidebarContent = document.getElementById('sidebar-content');
  const chats = chatService.getChats()
    .filter(c => c.user1 === currentUser.id || c.user2 === currentUser.id)
    .sort((a, b) => b.lastActivity - a.lastActivity);
  const users = authService.getUsers();
  sidebarContent.innerHTML = chats.map(chat => {
    const otherId = chat.user1 === currentUser.id ? chat.user2 : chat.user1;
    const otherUser = users.find(u => u.id === otherId);
    if (!otherUser) return '';
    const msgs = chatService.getMessages(chat.id);
    const lastMsg = msgs[msgs.length - 1];
    const unread = msgs.filter(m => m.sender !== currentUser.id && !m.seen).length;
    const avatarStyle = otherUser.profilePic
      ? `style="background-image:url(${otherUser.profilePic});background-size:cover;background-position:center;"`
      : '';
    return `<div class="chat-item" data-chatid="${chat.id}">
      <div class="avatar" ${avatarStyle}>${otherUser.profilePic ? '' : otherUser.name.charAt(0).toUpperCase()}</div>
      <div class="chat-item-info">
        <div class="chat-item-name">${escapeHtml(otherUser.name)}</div>
        <div class="chat-item-lastmsg">${lastMsg ? (lastMsg.type === 'text' ? escapeHtml(lastMsg.content) : '📎 Media') : 'Start chatting'}</div>
      </div>
      ${unread ? `<span class="unread-badge">${unread}</span>` : ''}
    </div>`;
  }).join('');

  document.querySelectorAll('.chat-item').forEach(item => {
    item.addEventListener('click', () => openChat(item.dataset.chatid));
  });
}

function openChat(chatId) {
  activeChatId = chatId;
  const chat = chatService.getChats().find(c => c.id === chatId);
  if (!chat) return;
  const otherId = chat.user1 === currentUser.id ? chat.user2 : chat.user1;
  const otherUser = authService.getUsers().find(u => u.id === otherId);
  if (!otherUser) return;

  document.getElementById('chat-name').textContent = otherUser.name;
  const avatar = document.getElementById('chat-avatar');
  if (otherUser.profilePic) {
    avatar.style.backgroundImage = `url(${otherUser.profilePic})`;
    avatar.style.backgroundSize = 'cover';
    avatar.style.backgroundPosition = 'center';
    avatar.textContent = '';
  } else {
    avatar.style.backgroundImage = '';
    avatar.textContent = otherUser.name.charAt(0).toUpperCase();
  }

  document.getElementById('empty-state').style.display = 'none';
  document.getElementById('chat-view').style.display = 'flex';

  // Mark messages as seen
  const msgs = chatService.getMessages(chatId);
  msgs.forEach(m => { if (m.sender !== currentUser.id) m.seen = true; });
  chatService.saveMessages(chatId, msgs);

  renderMessages(true);
  renderChatList();

  // On mobile, close sidebar
  document.getElementById('sidebar').classList.remove('open');
}

function renderMessages(scrollBottom = false) {
  if (!activeChatId) return;
  const msgs = chatService.getMessages(activeChatId);
  const container = document.getElementById('messages-list');
  container.innerHTML = msgs.map(msg => {
    const isSent = msg.sender === currentUser.id;
    let content = '';
    if (msg.type === 'text') content = escapeHtml(msg.content);
    else if (msg.type === 'image') content = `<img src="${msg.content}" loading="lazy" onclick="viewFullImage('${msg.content}')">`;
    else if (msg.type === 'video') content = `<video src="${msg.content}" controls></video>`;
    else if (msg.type === 'voice') content = `<audio src="${msg.content}" controls></audio>`;
    return `<div class="message-row ${isSent ? 'sent' : 'received'}">
      <div class="message-bubble">
        ${content}
        <div class="message-meta">
          <span>${new Date(msg.timestamp).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>
          ${isSent ? `<span>${msg.seen ? '✓✓' : '✓'}</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
  if (scrollBottom) scrollToBottom();
}

function scrollToBottom() {
  const mc = document.getElementById('messages-container');
  setTimeout(() => { mc.scrollTop = mc.scrollHeight; }, 50);
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(text));
  return div.innerHTML;
}

// ---------- MESSAGE SENDING ----------
async function sendMessage(type = 'text', content = '') {
  if (!activeChatId || !content) return;
  const msg = {
    id: crypto.randomUUID(),
    sender: currentUser.id,
    type,
    content,
    timestamp: Date.now(),
    seen: false
  };
  chatService.addMessage(activeChatId, msg);
  renderMessages(true);
  broadcastMessage({ chatId: activeChatId, msg });
  const sendBtn = document.getElementById('btn-send');
  sendBtn.style.transform = 'scale(0.8)';
  setTimeout(() => sendBtn.style.transform = '', 150);
  renderChatList();
}

function handleIncomingMessage({ chatId, msg }) {
  if (msg.sender === currentUser.id) return;
  chatService.addMessage(chatId, msg);
  if (activeChatId === chatId) {
    const msgs = chatService.getMessages(chatId);
    msgs.forEach(m => { if (m.sender !== currentUser.id) m.seen = true; });
    chatService.saveMessages(chatId, msgs);
    renderMessages(true);
  }
  renderChatList();
  if (Notification.permission === 'granted') {
    const other = authService.getUsers().find(u => u.id === msg.sender);
    new Notification('Zerralink', {
      body: `${other?.name}: ${msg.type === 'text' ? msg.content : 'New media'}`
    });
  }
}

// ---------- VOICE RECORDING ----------
let mediaRecorder, audioChunks = [];

async function startVoice() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    audioChunks = [];
    mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
    mediaRecorder.onstop = async () => {
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      const url = URL.createObjectURL(blob);
      await sendMessage('voice', url);
      document.getElementById('voice-recorder').style.display = 'none';
      stream.getTracks().forEach(t => t.stop());
    };
    mediaRecorder.start();
    document.getElementById('voice-recorder').style.display = 'flex';
    let sec = 0;
    const timer = document.getElementById('voice-timer');
    timer.textContent = '00:00';
    const interval = setInterval(() => {
      sec++;
      timer.textContent = `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`;
    }, 1000);
    document.getElementById('btn-voice-stop').onclick = () => { clearInterval(interval); mediaRecorder.stop(); };
    document.getElementById('btn-voice-cancel').onclick = () => {
      clearInterval(interval);
      mediaRecorder.onstop = () => { stream.getTracks().forEach(t => t.stop()); };
      mediaRecorder.stop();
      document.getElementById('voice-recorder').style.display = 'none';
    };
  } catch (err) {
    alert('Microphone access denied.');
  }
}

// ---------- STATUS VIEWER ----------
let statusViewerInterval;

function openStatusViewer(userId) {
  const statuses = statusService.cleanExpired().filter(s => s.userId === userId);
  if (!statuses.length) return;
  const modal = document.getElementById('status-viewer-modal');
  modal.style.display = 'flex';
  let currentIndex = 0;
  const progressContainer = document.getElementById('status-progress-bar');
  const contentDiv = document.getElementById('status-viewer-content');

  function renderStatus(index) {
    currentIndex = index;
    const s = statuses[index];
    contentDiv.innerHTML = '';
    if (s.type === 'image') contentDiv.innerHTML = `<img src="${s.content}" alt="status">`;
    else if (s.type === 'video') contentDiv.innerHTML = `<video src="${s.content}" autoplay muted loop playsinline></video>`;
    else if (s.type === 'text') contentDiv.innerHTML = `<p style="color:var(--text-primary);padding:2rem;font-size:1.2rem;text-align:center;">${escapeHtml(s.content)}</p>`;
    progressContainer.innerHTML = statuses.map((_, i) =>
      `<div class="progress-segment"><div class="progress-segment-fill" style="width:${i < index ? 100 : 0}%"></div></div>`
    ).join('');
    const fills = document.querySelectorAll('.progress-segment-fill');
    let progress = 0;
    clearInterval(statusViewerInterval);
    statusViewerInterval = setInterval(() => {
      progress += 1;
      if (fills[index]) fills[index].style.width = `${progress}%`;
      if (progress >= 100) {
        clearInterval(statusViewerInterval);
        if (index < statuses.length - 1) renderStatus(index + 1);
        else closeStatusViewer();
      }
    }, 50);
  }

  renderStatus(0);

  document.getElementById('btn-status-next').onclick = () => {
    clearInterval(statusViewerInterval);
    if (currentIndex < statuses.length - 1) renderStatus(currentIndex + 1);
    else closeStatusViewer();
  };
  document.getElementById('btn-status-prev').onclick = () => {
    clearInterval(statusViewerInterval);
    if (currentIndex > 0) renderStatus(currentIndex - 1);
  };
  document.getElementById('btn-close-status-viewer').onclick = closeStatusViewer;
}

function closeStatusViewer() {
  clearInterval(statusViewerInterval);
  document.getElementById('status-viewer-modal').style.display = 'none';
}

function viewFullImage(src) {
  document.getElementById('image-viewer-img').src = src;
  document.getElementById('image-viewer-modal').style.display = 'flex';
}

// ---------- SETTINGS ----------
function openSettings() {
  document.getElementById('settings-name').value = currentUser.name;
  document.getElementById('settings-bio').value = currentUser.bio || '';
  document.getElementById('settings-theme').value = document.documentElement.dataset.theme || 'dark';
  const preview = document.getElementById('settings-avatar-preview');
  if (currentUser.profilePic) {
    preview.style.backgroundImage = `url(${currentUser.profilePic})`;
    preview.style.backgroundSize = 'cover';
    preview.textContent = '';
  } else {
    preview.style.backgroundImage = '';
    preview.textContent = currentUser.name.charAt(0).toUpperCase();
  }
  document.getElementById('settings-modal').style.display = 'flex';
}

// ---------- STATUS & DISCOVER RENDERING ----------
function renderStatusList() {
  const statuses = statusService.cleanExpired();
  const users = authService.getUsers();
  const statusList = document.getElementById('status-list');
  const html = users.map(user => {
    const userSt = statuses.filter(s => s.userId === user.id);
    if (!userSt.length) return '';
    return `<div class="status-item" data-userid="${user.id}">
      <div class="avatar" style="border: 3px solid var(--accent);">${user.name.charAt(0).toUpperCase()}</div>
      <div class="chat-item-info">
        <div class="chat-item-name">${escapeHtml(user.name)}</div>
        <div class="chat-item-lastmsg">${userSt.length} update${userSt.length > 1 ? 's' : ''}</div>
      </div>
    </div>`;
  }).join('');
  statusList.innerHTML = html || '<p style="color:var(--text-secondary);padding:1rem;">No status updates yet</p>';
  document.querySelectorAll('.status-item').forEach(item => {
    item.addEventListener('click', () => openStatusViewer(item.dataset.userid));
  });
}

function renderDiscoverList() {
  const users = authService.getUsers().filter(u => u.id !== currentUser.id);
  const discoverList = document.getElementById('discover-list');
  discoverList.innerHTML = users.length
    ? users.map(user => `
      <div class="discover-item" data-userid="${user.id}">
        <div class="avatar">${user.name.charAt(0).toUpperCase()}</div>
        <div class="chat-item-info">
          <div class="chat-item-name">${escapeHtml(user.name)}</div>
          <div class="chat-item-lastmsg">@${escapeHtml(user.username)}</div>
        </div>
      </div>
    `).join('')
    : '<p style="color:var(--text-secondary);padding:1rem;">No other users yet. Share the app with a friend!</p>';

  document.querySelectorAll('.discover-item').forEach(item => {
    item.addEventListener('click', () => {
      const chat = chatService.createOrGetChat(currentUser.id, item.dataset.userid);
      navigateTo('chats');
      openChat(chat.id);
    });
  });
}

function openStatusUpload() {
  const type = prompt('Status type? Enter: text, image, or video');
  if (!type) return;
  const t = type.trim().toLowerCase();
  if (t === 'text') {
    const text = prompt('Enter your status text:');
    if (text && text.trim()) {
      statusService.addStatus(currentUser.id, 'text', text.trim());
      renderStatusList();
    }
  } else if (t === 'image' || t === 'video') {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = t === 'image' ? 'image/*' : 'video/*';
    input.onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      statusService.addStatus(currentUser.id, t, url);
      renderStatusList();
    };
    input.click();
  } else {
    alert('Invalid type. Please enter text, image, or video.');
  }
}

// ---------- EVENT LISTENERS ----------
function attachEventListeners() {

  // ---- AUTH TABS ---- (the core fix)
  document.querySelectorAll('.auth-tab').forEach(tab => {
    tab.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      const targetTab = this.dataset.tab;

      // Update tab active state
      document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
      this.classList.add('active');

      // Update form active state
      document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
      const targetForm = document.getElementById(`${targetTab}-form`);
      if (targetForm) targetForm.classList.add('active');

      // Clear errors
      document.getElementById('login-error').textContent = '';
      document.getElementById('signup-error').textContent = '';
    });
  });

  // ---- AUTH FORM SUBMISSIONS ----
  document.getElementById('login-form').addEventListener('submit', e => {
    e.preventDefault();
    const u = document.getElementById('login-username').value.trim();
    const p = document.getElementById('login-password').value;
    if (!u || !p) {
      document.getElementById('login-error').textContent = 'Please fill in all fields.';
      return;
    }
    const res = authService.login(u, p);
    if (res.error) {
      document.getElementById('login-error').textContent = res.error;
    } else {
      currentUser = res.user;
      authService.setCurrentUser(currentUser);
      showApp();
    }
  });

  document.getElementById('signup-form').addEventListener('submit', e => {
    e.preventDefault();
    const name = document.getElementById('signup-name').value.trim();
    const username = document.getElementById('signup-username').value.trim();
    const password = document.getElementById('signup-password').value;
    if (!name || !username || !password) {
      document.getElementById('signup-error').textContent = 'Please fill in all fields.';
      return;
    }
    const res = authService.signup(name, username, password);
    if (res.error) {
      document.getElementById('signup-error').textContent = res.error;
    } else {
      currentUser = res.user;
      authService.setCurrentUser(currentUser);
      showApp();
    }
  });

  // ---- SIDEBAR NAVIGATION ----
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => navigateTo(item.dataset.view));
  });

  // ---- MESSAGE SENDING ----
  const sendBtn = document.getElementById('btn-send');
  const msgInput = document.getElementById('message-input');

  sendBtn.addEventListener('click', () => {
    const preview = document.getElementById('media-preview');
    if (preview.style.display !== 'none') return; // handled by file change handler
    if (msgInput.value.trim()) {
      sendMessage('text', msgInput.value.trim());
      msgInput.value = '';
    }
  });

  msgInput.addEventListener('keypress', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      sendBtn.click();
    }
  });

  // ---- FILE ATTACH ----
  document.getElementById('btn-attach').addEventListener('click', () => {
    document.getElementById('file-input').click();
  });

  document.getElementById('file-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const previewImg = document.getElementById('media-preview-img');
    const previewVid = document.getElementById('media-preview-video');
    const preview = document.getElementById('media-preview');
    const isImage = file.type.startsWith('image/');

    if (isImage) {
      previewImg.src = url;
      previewImg.style.display = 'block';
      previewVid.style.display = 'none';
    } else {
      previewVid.src = url;
      previewVid.style.display = 'block';
      previewImg.style.display = 'none';
    }
    preview.style.display = 'block';

    // Override send for this media
    const onSend = async () => {
      const type = isImage ? 'image' : 'video';
      await sendMessage(type, url);
      preview.style.display = 'none';
      e.target.value = '';
      sendBtn.removeEventListener('click', onSend);
    };

    sendBtn.addEventListener('click', onSend, { once: true });
  });

  document.getElementById('btn-cancel-preview').addEventListener('click', () => {
    document.getElementById('media-preview').style.display = 'none';
    document.getElementById('file-input').value = '';
  });

  // ---- VOICE ----
  document.getElementById('btn-voice').addEventListener('click', startVoice);

  // ---- SETTINGS ----
  document.getElementById('btn-settings-open').addEventListener('click', openSettings);

  document.getElementById('btn-change-pic').addEventListener('click', () => {
    document.getElementById('settings-pic-input').click();
  });

  document.getElementById('settings-pic-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const preview = document.getElementById('settings-avatar-preview');
      preview.style.backgroundImage = `url(${ev.target.result})`;
      preview.style.backgroundSize = 'cover';
      preview.textContent = '';
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('btn-save-settings').addEventListener('click', () => {
    currentUser.name = document.getElementById('settings-name').value.trim() || currentUser.name;
    currentUser.bio = document.getElementById('settings-bio').value;
    const theme = document.getElementById('settings-theme').value;
    document.documentElement.dataset.theme = theme;

    const picInput = document.getElementById('settings-pic-input');
    if (picInput.files[0]) {
      const reader = new FileReader();
      reader.onload = ev => {
        currentUser.profilePic = ev.target.result;
        persistUserUpdate();
      };
      reader.readAsDataURL(picInput.files[0]);
    } else {
      persistUserUpdate();
    }

    function persistUserUpdate() {
      const users = authService.getUsers();
      const idx = users.findIndex(u => u.id === currentUser.id);
      if (idx !== -1) users[idx] = currentUser;
      authService.saveUsers(users);
      authService.setCurrentUser(currentUser);
      renderSidebarUser();
      document.getElementById('settings-modal').style.display = 'none';
    }
  });

  document.getElementById('btn-logout').addEventListener('click', () => {
    authService.setCurrentUser(null);
    currentUser = null;
    activeChatId = null;
    location.reload();
  });

  // ---- FAB ----
  const fabMenu = document.getElementById('fab-menu');
  document.getElementById('fab-main').addEventListener('click', () => {
    fabMenu.style.display = fabMenu.style.display === 'none' ? 'flex' : 'none';
  });

  document.querySelectorAll('.fab-item').forEach(item => {
    item.addEventListener('click', () => {
      const action = item.dataset.action;
      fabMenu.style.display = 'none';
      if (action === 'new-chat') navigateTo('discover');
      else if (action === 'new-status') openStatusUpload();
    });
  });

  // ---- MODAL CLOSES ----
  document.getElementById('btn-close-settings-modal').addEventListener('click', () => {
    document.getElementById('settings-modal').style.display = 'none';
  });
  document.getElementById('btn-close-image-viewer').addEventListener('click', () => {
    document.getElementById('image-viewer-modal').style.display = 'none';
  });

  // Close modals on overlay click
  document.getElementById('settings-modal').addEventListener('click', (e) => {
    if (e.target === document.getElementById('settings-modal')) {
      document.getElementById('settings-modal').style.display = 'none';
    }
  });
  document.getElementById('image-viewer-modal').addEventListener('click', (e) => {
    if (e.target === document.getElementById('image-viewer-modal')) {
      document.getElementById('image-viewer-modal').style.display = 'none';
    }
  });

  // ---- THEME TOGGLE ----
  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
  });

  // ---- MOBILE SIDEBAR BACK ----
  document.getElementById('btn-back-sidebar').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });

  // ---- NOTIFICATION PERMISSION ----
  if ('Notification' in window) {
    Notification.requestPermission().catch(() => {});
  }

  // ---- SEARCH CHATS ----
  document.getElementById('chat-search').addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase();
    document.querySelectorAll('.chat-item').forEach(item => {
      const name = item.querySelector('.chat-item-name')?.textContent.toLowerCase() || '';
      const msg = item.querySelector('.chat-item-lastmsg')?.textContent.toLowerCase() || '';
      item.style.display = (name.includes(query) || msg.includes(query)) ? 'flex' : 'none';
    });
  });
}