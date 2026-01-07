// chat client for frontend/chat.html
let socket = null;
let allConversations = []; // Store all conversations for searching
let unreadCounts = {}; // { userId: count }

// Global indicator functions (exposed early for appendMessageIfOpen to use)
function showNewMessagesIndicator(count) {
  let btn = document.getElementById('newMessagesBtn');
  if (!btn) {
    btn = document.createElement('div');
    btn.id = 'newMessagesBtn';
    btn.className = 'new-messages-indicator';
    btn.innerHTML = '<span class="dot"></span><span id="newMsgText">New messages</span>';
    document.body.appendChild(btn);
    btn.addEventListener('click', () => {
      const chatWindow = document.getElementById('chatWindow');
      if (chatWindow) chatWindow.scrollTop = chatWindow.scrollHeight;
      hideNewMessagesIndicator();
      if (window.currentConversationWith) clearUnread(window.currentConversationWith);
    });
  }
  const txt = document.getElementById('newMsgText');
  if (txt) txt.textContent = count && count > 1 ? `${count} new messages` : 'New messages';
  btn.classList.add('show');
}

function hideNewMessagesIndicator() {
  const btn = document.getElementById('newMessagesBtn');
  if (!btn) return;
  btn.classList.remove('show');
}

function loadUnreadCounts() {
  try {
    const raw = localStorage.getItem('unreadCounts');
    unreadCounts = raw ? JSON.parse(raw) : {};
    console.log('loadUnreadCounts ->', unreadCounts);
  } catch (e) { unreadCounts = {}; }
}

function saveUnreadCounts() {
  try { localStorage.setItem('unreadCounts', JSON.stringify(unreadCounts)); console.log('saveUnreadCounts ->', unreadCounts); } catch (e) {}
}

function setUnread(userId, count) {
  if (!userId) return;
  if (count && count > 0) {
    unreadCounts[userId] = count;
  } else {
    delete unreadCounts[userId];
  }
  console.log('setUnread -> userId:', userId, 'count:', count, 'unreadCounts now:', unreadCounts);
  saveUnreadCounts();
  updateConversationBadge(userId);
}

function incrementUnread(userId, by = 1) {
  if (!userId) return;
  const cur = parseInt(unreadCounts[userId] || 0, 10) || 0;
  const newCount = cur + by;
  console.log('🔔 incrementUnread called userId:', userId, 'from:', cur, 'to:', newCount);
  setUnread(userId, newCount);
}

function clearUnread(userId) {
  if (!userId) return;
  setUnread(userId, 0);
  // Tell server to clear persisted unread count for this conversation
  try {
    // If this appears to be a user conversation (has data-user-id), notify server. For groups, just clear client-side.
    const userConvEl = document.querySelector(`.conversation-item[data-user-id="${userId}"]`);
    if (userConvEl) {
      fetch(`/api/unread-counts/${userId}/clear`, { method: 'POST', headers: { 'Authorization': 'Bearer ' + getToken() } }).catch(e => console.error('clearUnread API error', e));
    }
  } catch (e) {
    console.error('clearUnread error', e);
  }
}

function updateConversationBadge(userId) {
  try {
    // Support both user conversations and group conversations
    let container = document.querySelector(`.conversation-item[data-user-id="${userId}"]`);
    if (!container) container = document.querySelector(`.conversation-item[data-group-id="${userId}"]`);
    console.log('🏷️ updateConversationBadge userId:', userId, 'container found:', !!container);
    if (!container) return;
    const convMeta = container.querySelector('.conv-meta .conv-badge');
    console.log('convMeta found:', !!convMeta);
    if (!convMeta) return;
    const count = parseInt(unreadCounts[userId] || 0, 10) || 0;
    console.log('Setting badge for userId:', userId, 'count:', count);
    if (count > 0) {
      // Show numeric unread badge like WhatsApp (green circle with count)
      convMeta.innerHTML = `<span class="unread-badge" style="background-color: #25d366; color: white; border-radius: 50%; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: bold; min-width: 24px;">${count > 99 ? '99+' : count}</span>`;
      console.log('✅ Badge set to:', count);
    } else {
      convMeta.innerHTML = '';
      console.log('❌ Badge cleared');
    }
  } catch (e) { console.error('updateConversationBadge error', e); }
}

function getUser() {
  const u = sessionStorage.getItem('user');
  return u ? JSON.parse(u) : null;
}

// Helper: prefer sessionStorage (per-window) then fallback to localStorage
function getToken() {
  return sessionStorage.getItem('token') || localStorage.getItem('token') || null;
}

// Initialize and display profile pictures
function initializeProfilePictures() {
  const user = JSON.parse(sessionStorage.getItem('user') || localStorage.getItem('user') || '{}');
  
  // Display current user's profile picture
  if (user.profile_picture_url) {
    const profileImg = document.getElementById('profileImg');
    const profileText = document.getElementById('profileText');
    if (profileImg) {
      profileImg.src = user.profile_picture_url;
      profileImg.style.display = 'block';
      if (profileText) profileText.style.display = 'none';
    }
  }
}

// Display other user's profile picture in chat header
function displayOtherUserProfilePicture(user) {
  if (user && user.profile_picture_url) {
    const otherImg = document.getElementById('otherImg');
    const otherText = document.getElementById('otherText');
    if (otherImg) {
      otherImg.src = user.profile_picture_url;
      otherImg.style.display = 'block';
      if (otherText) otherText.style.display = 'none';
    }
  } else {
    // Show fallback avatar
    const otherImg = document.getElementById('otherImg');
    const otherText = document.getElementById('otherText');
    if (otherImg) otherImg.style.display = 'none';
    if (otherText && user) otherText.textContent = user.username.charAt(0).toUpperCase();
  }
}

function getToken() {
  return sessionStorage.getItem('token') || localStorage.getItem('token') || null;
}
async function loadConversations() {
  const token = getToken();
  const res = await fetch('/api/conversations', { headers: { Authorization: 'Bearer ' + token } });
  const body = await res.json();
  console.log('Conversations response:', body);
  const container = document.getElementById('conversations');
  container.innerHTML = '';
  if (!body.ok) {
    console.error('Conversations error:', body.error);
    return;
  }
  if (!body.conversations || body.conversations.length === 0) {
    container.innerHTML = '<div style="padding:20px;color:var(--muted);text-align:center">No conversations yet</div>';
    return;
  }
  
  // Load unread counts, store all conversations for search and render
  loadUnreadCounts();
  allConversations = body.conversations;
  renderConversations(body.conversations);
  // Apply unread badges for any counts we have stored (user or group)
  try {
    Object.keys(unreadCounts || {}).forEach(uid => {
      updateConversationBadge(uid);
    });
  } catch (e) { console.error('Error applying unread badges after render:', e); }
}

function renderConversations(conversations) {
  const container = document.getElementById('conversations');
  container.innerHTML = '';
  
  if (!conversations || conversations.length === 0) {
    container.innerHTML = '<div style="padding:20px;color:var(--muted);text-align:center">No conversations found</div>';
    return;
  }
  
  conversations.forEach(c => {
    const el = document.createElement('div');
    el.className = 'conversation-item';
    
    // Check if this is a group or a user conversation
    const isGroup = c.is_group === true;
    
    if (isGroup) {
      // Group conversation
      el.setAttribute('data-group-id', c.id);
      const groupName = c.username || c.name || 'Group';  // Use username (aliased from name) or name
      
      const avatarDiv = document.createElement('div');
      avatarDiv.className = 'avatar';
      avatarDiv.textContent = (groupName||'G').charAt(0).toUpperCase();
      
      const convInfo = document.createElement('div');
      convInfo.className = 'conv-info';
      
      const groupNameEl = document.createElement('h3');
      groupNameEl.textContent = groupName;
      convInfo.appendChild(groupNameEl);
      
      const lastMsg = document.createElement('p');
      lastMsg.textContent = c.message || 'No messages';
      convInfo.appendChild(lastMsg);
      
      const convMeta = document.createElement('div');
      convMeta.className = 'conv-meta';
      
      const timeSpan = document.createElement('span');
      timeSpan.className = 'time';
      timeSpan.textContent = c.sent_at ? new Date(c.sent_at).toLocaleString() : '';
      convMeta.appendChild(timeSpan);
      
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'conv-badge';
      convMeta.appendChild(badgeSpan);
      
      el.appendChild(avatarDiv);
      el.appendChild(convInfo);
      el.appendChild(convMeta);
      
      el.addEventListener('click', () => {
        document.querySelectorAll('.conversation-item').forEach(i => i.classList.remove('active'));
        el.classList.add('active');
        window.currentGroupId = c.id;
        loadGroupChat(c.id);
      });
    } else {
      // User conversation
      el.setAttribute('data-user-id', c.id);
      
      // Create avatar element
      const avatarDiv = document.createElement('div');
      avatarDiv.className = 'avatar';
      
      if (c.profile_picture_url) {
        // Show profile picture
        const img = document.createElement('img');
        img.src = c.profile_picture_url;
        img.alt = c.username;
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.borderRadius = '8px';
        img.style.objectFit = 'cover';
        avatarDiv.appendChild(img);
      } else {
        // Show initial fallback
        avatarDiv.textContent = (c.username||'U').charAt(0).toUpperCase();
      }
      
      const convInfo = document.createElement('div');
      convInfo.className = 'conv-info';
      
      const userName = document.createElement('h3');
      userName.textContent = c.username;
      convInfo.appendChild(userName);
      
      const lastMsg = document.createElement('p');
      lastMsg.textContent = c.message || 'No messages';
      convInfo.appendChild(lastMsg);
      
      const convMeta = document.createElement('div');
      convMeta.className = 'conv-meta';
      
      const timeSpan = document.createElement('span');
      timeSpan.className = 'time';
      timeSpan.textContent = c.sent_at ? new Date(c.sent_at).toLocaleString() : '';
      convMeta.appendChild(timeSpan);
      
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'conv-badge';
      convMeta.appendChild(badgeSpan);
      
      el.appendChild(avatarDiv);
      el.appendChild(convInfo);
      el.appendChild(convMeta);
      
      el.addEventListener('click', () => {
        document.querySelectorAll('.conversation-item').forEach(i => i.classList.remove('active'));
        el.classList.add('active');
        window.currentConversationWith = c.id;
        window.currentUserName = c.username;
        
        // Update header with selected user
        document.getElementById('otherName').textContent = c.username;
        document.getElementById('otherStatus').textContent = 'last seen recently';
        
        // Display user's profile picture
        displayOtherUserProfilePicture(c);
        
        // Clear unread for this conversation when user opens it
        clearUnread(c.id);
        loadConversation(c.id);
      });
      // Update badge if we have unread
      updateConversationBadge(c.id);
    }
    
    container.appendChild(el);
  });
}
// Update conversation preview text/time and move it to top of the list.
function updateConversationPreview(id, text, sent_at, isGroup = false) {
  try {
    const container = document.getElementById('conversations');
    if (!container) return;
    const convId = Number(id);
    let idx = -1;
    for (let i = 0; i < allConversations.length; i++) {
      const c = allConversations[i];
      if ((isGroup && c.is_group && Number(c.id) === convId) || (!isGroup && !c.is_group && Number(c.id) === convId)) {
        idx = i; break;
      }
    }
    const timeText = sent_at ? (new Date(sent_at)).toLocaleString() : new Date().toLocaleString();
    if (idx !== -1) {
      const item = allConversations.splice(idx, 1)[0];
      item.message = text; item.sent_at = sent_at || new Date().toISOString();
      allConversations.unshift(item);
      const selector = isGroup ? `[data-group-id="${convId}"]` : `[data-user-id="${convId}"]`;
      const el = container.querySelector(selector);
      if (el) {
        const info = el.querySelector('.conv-info p'); if (info) info.textContent = text || 'No messages';
        const timeEl = el.querySelector('.conv-meta .time'); if (timeEl) timeEl.textContent = timeText;
        container.prepend(el);
      } else {
        renderConversations(allConversations);
      }
    } else {
      const newConv = { id: convId, is_group: !!isGroup, username: isGroup ? 'Group' : 'User', message: text, sent_at: sent_at || new Date().toISOString() };
      allConversations.unshift(newConv);
      renderConversations(allConversations);
    }
  } catch (e) { console.error('updateConversationPreview error', e); }
}

async function loadConversation(otherId) {
  const token = getToken();
  const win = document.getElementById('chatWindow');
  win.innerHTML = '';
  // Clear group ID since we're loading a conversation
  window.currentGroupId = null;
  
  try {
    const res = await fetch('/api/messages?with=' + otherId, { headers: { Authorization: 'Bearer ' + token } });
    const body = await res.json();
    if (!body.ok) return;
    body.messages.forEach(m => {
      const fromMe = (m.sender_id === getUser().id);
      addMessageToWindow(m, fromMe);
    });
  } catch (e) { console.error(e); }
}

// Load messages for a group
async function loadGroupChat(groupId) {
  const token = getToken();
  const win = document.getElementById('chatWindow');
  win.innerHTML = '';
  window.currentGroupId = groupId;
  window.currentConversationWith = null;
  
  // Join the group room for Socket.IO
  if (window.socket) window.socket.emit('joinGroup', { group_id: groupId });
  
  try {
    const current = getUser();
    console.log('loadGroupChat - current user:', current);
    
    // Load group details with members
    const groupRes = await fetch('/api/groups/' + groupId, { headers: { Authorization: 'Bearer ' + token } });
    const groupBody = await groupRes.json();
    if (!groupBody.ok) return;
    
    const group = groupBody.group;
    document.getElementById('otherAvatar').textContent = (group.name||'G').charAt(0).toUpperCase();
    document.getElementById('otherName').textContent = group.name;
    document.getElementById('otherStatus').textContent = `Members: ${group.members.map(m => m.username).join(', ')}`;
    
    // Load group messages
    const messagesRes = await fetch('/api/groups/' + groupId + '/messages', { headers: { Authorization: 'Bearer ' + token } });
    const messagesBody = await messagesRes.json();
    if (!messagesBody.ok) return;
    
    messagesBody.messages.forEach(m => {
      const fromMe = current && (Number(m.sender_id) === Number(current.id));
      console.log('Loading message - sender_id:', m.sender_id, 'current.id:', current?.id, 'fromMe:', fromMe);
      addMessageToWindow(m, fromMe);
    });
    // Clear unread count for this group now that messages are loaded
    try { clearUnread(groupId); } catch (e) { console.error('Error clearing group unread:', e); }
  } catch (e) { console.error('Error loading group chat:', e); }
}

function addMessageToWindow(msg, fromMe, scroll = true) {
  const container = document.getElementById('chatWindow');
  if (!container) return;
  
  // Check if message already exists (prevent duplicates)
  if (msg.id && document.querySelector(`[data-msg-id="${msg.id}"]`)) {
    return;
  }
  
  // message payload may use `text` or `message`
  const text = msg.text || msg.message || '';
  const username = msg.username || 'Unknown';
  
  const el = document.createElement('div');
  
  // Determine if message is from me
  const isFromMe = fromMe === true;
  console.log('addMessageToWindow: isFromMe=', isFromMe, 'fromMe param=', fromMe, 'msg=', msg);
  
  el.className = 'bubble ' + (isFromMe ? 'me' : 'them');
  if (msg.id) el.setAttribute('data-msg-id', msg.id);
  
  // Format timestamp
  let timestamp = '';
  if (msg.sent_at || msg.created_at) {
    const date = new Date(msg.sent_at || msg.created_at);
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    timestamp = `${hours}:${minutes}`;
  }
  
  // Create message wrapper
  const msgWrapper = document.createElement('div');
  msgWrapper.style.display = 'flex';
  msgWrapper.style.flexDirection = 'column';
  msgWrapper.style.gap = '4px';
  msgWrapper.style.marginBottom = '8px';
  
  // For messages from me, align to right
  // For messages from others, align to left
  if (isFromMe) {
    msgWrapper.style.marginLeft = 'auto';
    msgWrapper.style.alignItems = 'flex-end';
  } else {
    msgWrapper.style.alignItems = 'flex-start';
  }
  
  // Show username for received messages
  if (!isFromMe && username) {
    const usernameSpan = document.createElement('span');
    usernameSpan.textContent = username;
    usernameSpan.style.fontSize = '12px';
    usernameSpan.style.fontWeight = 'bold';
    usernameSpan.style.color = 'var(--accent)';
    usernameSpan.style.marginLeft = '8px';
    msgWrapper.appendChild(usernameSpan);
  }
  
  // Message content row (bubble + reactions + timestamp)
  const contentRow = document.createElement('div');
  contentRow.style.display = 'flex';
  contentRow.style.flexDirection = 'row';
  contentRow.style.alignItems = 'flex-end';
  contentRow.style.gap = '8px';
  
  // Add profile picture for received messages
  if (!isFromMe && msg.profile_picture_url) {
    const avatarImg = document.createElement('img');
    avatarImg.src = msg.profile_picture_url;
    avatarImg.alt = username;
    avatarImg.style.width = '28px';
    avatarImg.style.height = '28px';
    avatarImg.style.borderRadius = '50%';
    avatarImg.style.objectFit = 'cover';
    contentRow.appendChild(avatarImg);
  } else if (!isFromMe) {
    // Fallback avatar with initial
    const avatarDiv = document.createElement('div');
    avatarDiv.textContent = (username || 'U').charAt(0).toUpperCase();
    avatarDiv.style.width = '28px';
    avatarDiv.style.height = '28px';
    avatarDiv.style.borderRadius = '50%';
    avatarDiv.style.backgroundColor = 'var(--accent)';
    avatarDiv.style.color = '#042a31';
    avatarDiv.style.display = 'flex';
    avatarDiv.style.alignItems = 'center';
    avatarDiv.style.justifyContent = 'center';
    avatarDiv.style.fontSize = '12px';
    avatarDiv.style.fontWeight = 'bold';
    avatarDiv.style.flexShrink = 0;
    contentRow.appendChild(avatarDiv);
  }
  
  if (msg.file_url) {
    // Mark bubble as containing media so CSS can remove the colored background
    el.classList.add('has-media');
    // Also apply inline styles to ensure the bubble background is removed (override `.bubble.me` gradient)
    el.style.background = 'transparent';
    el.style.padding = '6px';
    el.style.borderRadius = '8px';
    const fileUrl = msg.file_url;
    const filename = (msg.file_name || text.replace(/^📎\s*/, '') || (fileUrl.split('/').pop() || 'file'));
    const ext = (filename.split('.').pop() || '').toLowerCase().split('?')[0];
    const imageExts = ['png','jpg','jpeg','gif','webp','bmp','svg','avif'];
    const videoExts = ['mp4','webm','ogg','mov','mkv'];

    // Clear any text content for the bubble and render appropriate media
    el.innerHTML = '';

    // Helper to download via XHR and preserve filename
    const attachXhrDownload = (anchor, url, name) => {
      anchor.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.responseType = 'blob';
        xhr.onload = () => {
          const blobUrl = window.URL.createObjectURL(xhr.response);
          const link = document.createElement('a');
          link.href = blobUrl;
          link.download = name;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          window.URL.revokeObjectURL(blobUrl);
        };
        xhr.send();
      });
    };

    if (imageExts.includes(ext)) {
      const a = document.createElement('a');
      a.href = fileUrl;
      a.download = filename;
      a.style.display = 'inline-block';

      const img = document.createElement('img');
      img.src = fileUrl;
      img.alt = filename;
      img.style.maxWidth = '420px';
      img.style.maxHeight = '60vh';
      img.style.borderRadius = '8px';
      img.style.display = 'block';
      img.style.cursor = 'pointer';

      a.appendChild(img);
      attachXhrDownload(a, fileUrl, filename);
      el.appendChild(a);
    } else if (videoExts.includes(ext)) {
      const video = document.createElement('video');
      video.src = fileUrl;
      video.controls = true;
      video.style.maxWidth = '640px';
      video.style.maxHeight = '60vh';
      video.style.borderRadius = '8px';
      video.style.display = 'block';
      video.style.background = 'black';

      // Wrap video in a container so timestamp and reactions align
      el.appendChild(video);

      const dl = document.createElement('a');
      dl.href = fileUrl;
      dl.textContent = `Download ${filename}`;
      dl.download = filename;
      dl.style.display = 'inline-block';
      dl.style.marginTop = '6px';
      dl.style.textDecoration = 'underline';
      dl.style.cursor = 'pointer';
      attachXhrDownload(dl, fileUrl, filename);
      el.appendChild(dl);
    } else {
      // Fallback to download link for other file types
      const a = document.createElement('a');
      a.href = fileUrl;
      a.textContent = text || filename;
      a.download = filename || 'file';
      a.style.color = 'inherit';
      a.style.textDecoration = 'underline';
      a.style.cursor = 'pointer';
      attachXhrDownload(a, fileUrl, a.download);
      el.appendChild(a);
    }
  } else {
    el.textContent = text;
  }
  
  contentRow.appendChild(el);
  
  // Add timestamp
  if (timestamp) {
    const timeEl = document.createElement('span');
    timeEl.textContent = timestamp;
    timeEl.style.fontSize = '11px';
    timeEl.style.color = 'var(--muted)';
    timeEl.style.whiteSpace = 'nowrap';
    contentRow.appendChild(timeEl);
  }
  
  // If message is appended while user is scrolled up (not auto-scrolling)
  // and it's an incoming message (not fromMe), add a small white dot to indicate new
  console.log('addMessageToWindow - scroll:', scroll, 'fromMe:', isFromMe, 'msg:', msg);
  if (!scroll && !isFromMe) {
    const dot = document.createElement('span');
    dot.className = 'message-unread-dot';
    dot.title = 'New message';
    contentRow.appendChild(dot);
    console.log('✅ Added unread dot to message');
  } else {
    console.log('❌ No dot added - scroll:', scroll, 'fromMe:', isFromMe);
  }

  // Add reactions button
  if (msg.id) {
    const reactBtn = document.createElement('button');
    reactBtn.className = 'msg-react-btn';
    reactBtn.textContent = '😊';
    reactBtn.title = 'Add reaction';
    reactBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      showReactionPicker(msg.id, contentRow);
    };
    contentRow.appendChild(reactBtn);
  }

  // Container for reactions display
  if (msg.id) {
    const reactionsContainer = document.createElement('div');
    reactionsContainer.className = 'message-reactions';
    reactionsContainer.setAttribute('data-msg-id', msg.id);
    contentRow.appendChild(reactionsContainer);
    // Load existing reactions
    loadMessageReactions(msg.id, reactionsContainer);
  }

  msgWrapper.appendChild(contentRow);
  container.appendChild(msgWrapper);
  if (scroll) container.scrollTop = container.scrollHeight;
}

// Delete message via API
function deleteMessageFn(messageId) {
  const token = getToken();
  console.log('deleteMessageFn token:', !!token);
  if (!token) {
    alert('Not authenticated (no token). Please login again.');
    return;
  }
  fetch(`/api/messages/${messageId}`, {
    method: 'DELETE',
    headers: { 'Authorization': 'Bearer ' + token }
  })
  .then(r => r.json())
  .then(data => {
    if (data.ok) {
      // Message will be removed by messageDeleted socket event
      console.log('✅ Message deleted', data);
    } else {
      console.error('Delete response', data);
      alert('Failed to delete message: ' + (data.error || 'unknown'));
    }
  })
  .catch(e => console.error('Delete error:', e));
}

// Delete-for-me: remove message from this user's view and notify server to persist the deletion
function deleteForMeFn(messageId, msgWrapper) {
  const token = getToken();
  console.log('deleteForMeFn token:', !!token, 'messageId:', messageId);
  if (!token) {
    alert('Not authenticated (no token). Please login again.');
    return;
  }
  fetch(`/api/messages/${messageId}/delete-for-me`, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token }
  })
  .then(r => {
    console.log('deleteForMe response status:', r.status);
    return r.json();
  })
  .then(data => {
    console.log('deleteForMe response data:', data);
    if (data.ok) {
      // Remove from DOM immediately — find the wrapper parent and remove it
      let wrapper = msgWrapper;
      if (!wrapper) {
        const el = document.querySelector(`[data-msg-id="${messageId}"]`);
        if (el) wrapper = el.closest('div[style*="display: flex"]') || el.parentElement;
      }
      if (wrapper && wrapper.parentElement) {
        wrapper.remove();
        console.log('✅ Message removed from DOM');
      }
    } else {
      console.error('deleteForMe response', data);
      alert('Failed to delete message: ' + (data.error || 'unknown'));
    }
  })
  .catch(e => console.error('deleteForMe error:', e));
}

// Show reaction emoji picker popup
function showReactionPicker(messageId, msgWrapper) {
  const emojis = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎉'];
  const picker = document.createElement('div');
  picker.className = 'reaction-picker';
  emojis.forEach(emoji => {
    const btn = document.createElement('button');
    btn.textContent = emoji;
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      addReactionFn(messageId, emoji);
      picker.remove();
    };
    picker.appendChild(btn);
  });
  
  // Position picker near the message
  picker.style.position = 'absolute';
  msgWrapper.style.position = 'relative';
  msgWrapper.appendChild(picker);
  
  // Close picker when clicking outside
  setTimeout(() => {
    document.addEventListener('click', function close(e) {
      if (!picker.contains(e.target)) {
        picker.remove();
        document.removeEventListener('click', close);
      }
    });
  }, 0);
}

// Add reaction via API
function addReactionFn(messageId, emoji) {
  const token = getToken();
  console.log('addReactionFn token:', !!token, 'emoji:', emoji, 'messageId:', messageId);
  if (!token) {
    alert('Not authenticated (no token). Please login again.');
    return;
  }
  fetch(`/api/messages/${messageId}/reactions`, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ emoji })
  })
  .then(r => r.json())
  .then(data => {
    if (data.ok) {
      console.log('✅ Reaction added', data);
      updateReactionsDisplay(messageId, data.reactions);
    } else {
      console.error('Add reaction response', data);
      alert('Failed to add reaction: ' + (data.error || 'unknown'));
    }
  })
  .catch(e => console.error('Reaction error:', e));
}

// Load reactions for a message
function loadMessageReactions(messageId, container) {
  fetch(`/api/messages/${messageId}/reactions`)
  .then(r => r.json())
  .then(data => {
    if (data.ok && data.reactions.length > 0) {
      updateReactionsDisplay(messageId, data.reactions);
    }
  })
  .catch(e => console.error('Load reactions error:', e));
}

// Update reactions display
function updateReactionsDisplay(messageId, reactions) {
  const container = document.querySelector(`.message-reactions[data-msg-id="${messageId}"]`);
  if (!container) return;
  
  container.innerHTML = '';
  if (!reactions || reactions.length === 0) return;
  
  reactions.forEach(r => {
    const reactionEl = document.createElement('span');
    reactionEl.className = 'reaction-badge';
    reactionEl.textContent = `${r.emoji} ${r.count}`;
    reactionEl.title = `Reacted by ${r.count} user(s)`;
    reactionEl.style.cursor = 'pointer';
    reactionEl.onclick = (e) => {
      e.stopPropagation();
      // Toggle: remove if user already reacted, add otherwise
      toggleReaction(messageId, r.emoji);
    };
    container.appendChild(reactionEl);
  });
}

// Toggle reaction (remove if exists, add otherwise)
function toggleReaction(messageId, emoji) {
  const token = getToken();
  console.log('toggleReaction token:', !!token, 'emoji:', emoji, 'messageId:', messageId);
  if (!token) {
    alert('Not authenticated (no token). Please login again.');
    return;
  }
  // Try to remove first
  fetch(`/api/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`, {
    method: 'DELETE',
    headers: { 'Authorization': 'Bearer ' + token }
  })
  .then(r => r.json())
  .then(data => {
    if (data.ok) {
      updateReactionsDisplay(messageId, data.reactions);
    } else {
      console.log('Remove reaction returned', data, '- attempting to add instead');
      // If remove failed (not found), try add
      return fetch(`/api/messages/${messageId}/reactions`, {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ emoji })
      }).then(r => r.json()).then(d => {
        if (d.ok) updateReactionsDisplay(messageId, d.reactions); else console.error('Toggle add failed', d);
      });
    }
  })
  .catch(e => console.error('Toggle reaction error:', e));
}

function appendMessageIfOpen(msg) {
  const currentConv = window.currentConversationWith;
  const current = getUser();
  if (!current) {
    console.log('❌ No current user');
    return;
  }

  const senderId = Number(msg.sender_id);
  const recipientId = Number(msg.recipient_id);
  const otherId = (senderId === Number(current.id)) ? recipientId : senderId;
  
  console.log('👥 appendMessageIfOpen - currentConv:', currentConv, 'otherId:', otherId, 'senderId:', senderId, 'recipientId:', recipientId, 'currentUserId:', current.id);

  if (!currentConv) {
    // Not viewing any conversation, increment unread for the sender
    console.log('📍 Not in any conversation, incrementing unread for otherId:', otherId);
    incrementUnread(otherId);
    return;
  }

  // Check if message is for the currently open conversation
  const isForCurrent = (senderId === currentConv && recipientId === Number(current.id)) || (recipientId === currentConv && senderId === Number(current.id));
  console.log('isForCurrent:', isForCurrent);
  
  if (isForCurrent) {
    // Message is for current conversation
    const chatWindow = document.getElementById('chatWindow');
    const threshold = 60; // px tolerance
    const atBottom = chatWindow.scrollHeight - chatWindow.clientHeight - chatWindow.scrollTop <= threshold;
    console.log('✅ Message for current conversation, atBottom:', atBottom);
    addMessageToWindow(msg, senderId === Number(current.id), atBottom);
    if (atBottom) {
      clearUnread(currentConv);
    } else {
      incrementUnread(currentConv);
      const total = parseInt(unreadCounts[currentConv] || 0, 10) || 0;
      console.log('Showing indicator with count:', total);
      showNewMessagesIndicator(total);
    }
  } else {
    // Message is for a DIFFERENT conversation — increment unread for that conversation
    console.log('📍📍 Message for DIFFERENT conversation! incrementing unread for otherId:', otherId);
    incrementUnread(otherId);
  }
}

function initSocket() {
  if (window.socket && window.socket.connected) return;
  if (typeof io !== 'function') {
    console.warn('socket.io client not loaded');
    return;
  }
  socket = io();
  window.socket = socket;

  const token = sessionStorage.getItem('token');
  const current = getUser();
  if (current) {
    window.currentUserId = current.id;
    window.currentUserName = current.username;
  }
  if (token) socket.emit('authenticate', token);

  socket.on('connect', () => {
    console.log('socket connected');
    // Ensure we have persisted unread counts loaded when socket connects
    try {
      loadUnreadCounts();
      // Refresh badges for any conversations currently rendered
      Object.keys(unreadCounts || {}).forEach(uid => updateConversationBadge(uid));
    } catch (e) { console.error('Error loading unread counts on connect', e); }
  });

  socket.on('privateMessage', (msg) => {
    console.log('privateMessage received', msg);
    try {
      // Ensure we increment unread for the conversation if it's not currently open
      const current = getUser();
      const senderId = Number(msg.sender_id);
      const recipientId = Number(msg.recipient_id);
      const otherId = (senderId === Number(current?.id)) ? recipientId : senderId;
      const currentConv = window.currentConversationWith;
      if (!currentConv || String(currentConv) !== String(otherId)) {
        incrementUnread(otherId);
        // Show indicator with total for that conversation
        const total = parseInt(unreadCounts[otherId] || 0, 10) || 0;
        if (total > 0) showNewMessagesIndicator(total);
      }
      appendMessageIfOpen(msg);
    } catch (e) { console.error('appendMessageIfOpen error', e); }
  });

  socket.on('unreadUpdated', (serverUnreadCounts) => {
    try {
      // Merge server-provided counts into module-level unreadCounts (preserve client-only group counts)
      const serverCounts = serverUnreadCounts || {};
      Object.keys(serverCounts).forEach(k => { unreadCounts[k] = serverCounts[k]; });
      // Persist to localStorage
      saveUnreadCounts();
      // Update all conversation badges (server keys and any client keys)
      Object.keys(unreadCounts).forEach(userId => {
        updateConversationBadge(userId);
      });
    } catch (e) {
      console.error('unreadUpdated handler error', e);
    }
  });

  socket.on('messageDeleted', (data) => {
    const { messageId } = data;
    const msgEl = document.querySelector(`[data-msg-id="${messageId}"]`);
    if (msgEl) {
      msgEl.parentElement.style.opacity = '0.5';
      msgEl.parentElement.innerHTML = '<em style="color: var(--muted);">Message deleted</em>';
    }
  });

  socket.on('reactionsUpdated', (data) => {
    const { messageId, reactions } = data;
    updateReactionsDisplay(messageId, reactions);
  });

  socket.on('groupMessage', (msg) => {
    console.log('groupMessage received', msg);
    try {
      // Ensure we increment unread for the group if it's not currently open
      const currentGroupId = window.currentGroupId;
      if (!currentGroupId || String(currentGroupId) !== String(msg.group_id)) {
        incrementUnread(msg.group_id);
        const total = parseInt(unreadCounts[msg.group_id] || 0, 10) || 0;
        if (total > 0) showNewMessagesIndicator(total);
      }
      appendGroupMessageIfOpen(msg);
    } catch (e) { console.error('appendGroupMessageIfOpen error', e); }
  });

  socket.on('disconnect', () => {
    console.log('socket disconnected');
  });
}

// Exported for the page to call
window.initSocket = initSocket;
window.loadConversations = loadConversations;
window.addMessageToWindow = addMessageToWindow;

// Append group message if viewing that group
function appendGroupMessageIfOpen(msg) {
  const currentGroupId = window.currentGroupId;
  const current = getUser();
  if (!current) {
    console.log('❌ No current user');
    return;
  }

  if (!currentGroupId) {
    console.log('Not viewing any group; incrementing unread for group', msg.group_id);
    incrementUnread(msg.group_id);
    return;
  }
  if (msg.group_id !== currentGroupId) {
    console.log('Message for a different group; incrementing unread for group', msg.group_id);
    incrementUnread(msg.group_id);
    return;
  }

  if (msg.group_id === currentGroupId) {
    const chatWindow = document.getElementById('chatWindow');
    const threshold = 60;
    const atBottom = chatWindow.scrollHeight - chatWindow.clientHeight - chatWindow.scrollTop <= threshold;
    const fromMe = Number(msg.sender_id) === Number(current.id);
    console.log('✅ Group message received - sender_id:', msg.sender_id, 'current.id:', current.id, 'fromMe:', fromMe, 'atBottom:', atBottom, 'msg:', msg);
    addMessageToWindow(msg, fromMe, atBottom);
  }
}

// Emoji picker
document.addEventListener('DOMContentLoaded', () => {
  // Initialize profile pictures
  initializeProfilePictures();

  const emojiBtn = document.getElementById('emojiBtn');
  const emojiPicker = document.getElementById('emojiPicker');
  const messageInput = document.getElementById('messageInput');
  const fileBtn = document.getElementById('fileBtn');
  const fileInput = document.getElementById('fileInput');
  const messageForm = document.getElementById('messageForm');

  // Handle message form submission
  if (messageForm) {
    messageForm.addEventListener('submit', (e) => {
      e.preventDefault();
      
      const text = messageInput.value.trim();
      if (!text) return;
      
      // Check if viewing a group or a conversation
      const groupId = window.currentGroupId;
      const recipientId = window.currentConversationWith;
      
      if (!groupId && !recipientId) {
        alert('Select a conversation or group first');
        return;
      }

      if (window.socket && window.socket.connected) {
        if (groupId) {
          // Send group message
          window.socket.emit('groupMessage', { group_id: groupId, text });
        } else {
          // Send private message
          window.socket.emit('privateMessage', { recipient_id: recipientId, text });
        }
        messageInput.value = '';
      } else {
        alert('Socket not connected');
      }
    });
  }

  if (emojiBtn) {
    emojiBtn.addEventListener('click', (e) => {
      e.preventDefault();
      emojiPicker.style.display = emojiPicker.style.display === 'none' ? 'block' : 'none';
    });
  }

  if (emojiPicker) {
    const emojis = emojiPicker.querySelector('.emoji-grid').textContent.trim().split(/\s+/);
    emojiPicker.querySelector('.emoji-grid').innerHTML = '';
    emojis.forEach(emoji => {
      const span = document.createElement('span');
      span.textContent = emoji;
      span.style.cursor = 'pointer';
      span.addEventListener('click', () => {
        messageInput.value += emoji;
        emojiPicker.style.display = 'none';
        messageInput.focus();
      });
      emojiPicker.querySelector('.emoji-grid').appendChild(span);
    });
  }

  if (fileBtn) {
    fileBtn.addEventListener('click', (e) => {
      e.preventDefault();
      fileInput.click();
    });
  }

  // WhatsApp-style context menu: right-click on message to delete or react
  let currentContextMenu = null;
  document.addEventListener('contextmenu', (e) => {
    // Find the bubble element with data-msg-id
    const bubble = e.target.closest('[data-msg-id]');
    if (!bubble) return;
    
    e.preventDefault();
    const messageId = parseInt(bubble.getAttribute('data-msg-id'), 10);
    const msgWrapper = bubble.parentElement; // The flex wrapper
    const isMine = bubble.classList.contains('me');
    
    console.log('Context menu triggered - messageId:', messageId, 'isMine:', isMine);
    
    // Remove existing menu
    if (currentContextMenu) currentContextMenu.remove();
    
    const menu = document.createElement('div');
    menu.style.position = 'fixed';
    menu.style.left = e.pageX + 'px';
    menu.style.top = e.pageY + 'px';
    menu.style.background = 'var(--card)';
    menu.style.border = '1px solid var(--border)';
    menu.style.borderRadius = '8px';
    menu.style.boxShadow = '0 4px 12px rgba(0,0,0,0.3)';
    menu.style.zIndex = '9999';
    menu.style.minWidth = '140px';
    
    // React option (all messages)
    const reactOption = document.createElement('div');
    reactOption.style.padding = '10px 12px';
    reactOption.style.cursor = 'pointer';
    reactOption.style.color = 'var(--text)';
    reactOption.style.fontSize = '14px';
    reactOption.style.transition = 'background 0.2s';
    reactOption.textContent = '😊 React';
    reactOption.onmouseover = () => reactOption.style.background = 'rgba(255,255,255,0.1)';
    reactOption.onmouseout = () => reactOption.style.background = 'transparent';
    reactOption.onclick = (e) => {
      e.stopPropagation();
      console.log('React clicked for messageId:', messageId);
      showReactionPicker(messageId, msgWrapper);
      menu.remove();
    };
    menu.appendChild(reactOption);
    
    // Delete option (only own messages)
    if (isMine) {
      const deleteOption = document.createElement('div');
      deleteOption.style.padding = '10px 12px';
      deleteOption.style.cursor = 'pointer';
      deleteOption.style.color = '#ff6b6b';
      deleteOption.style.fontSize = '14px';
      deleteOption.style.borderTop = '1px solid var(--border)';
      deleteOption.style.transition = 'background 0.2s';
      deleteOption.textContent = '🗑️ Delete';
      deleteOption.onmouseover = () => deleteOption.style.background = 'rgba(255,107,107,0.1)';
      deleteOption.onmouseout = () => deleteOption.style.background = 'transparent';
      deleteOption.onclick = (e) => {
        e.stopPropagation();
        console.log('Delete clicked for messageId:', messageId);
        if (confirm('Delete this message?')) {
          deleteMessageFn(messageId);
        }
        menu.remove();
      };
      menu.appendChild(deleteOption);
    }
    
    // Delete for me option (for received messages)
    if (!isMine) {
      const deleteForMeOption = document.createElement('div');
      deleteForMeOption.style.padding = '10px 12px';
      deleteForMeOption.style.cursor = 'pointer';
      deleteForMeOption.style.color = '#ff6b6b';
      deleteForMeOption.style.fontSize = '14px';
      deleteForMeOption.style.borderTop = '1px solid var(--border)';
      deleteForMeOption.style.transition = 'background 0.2s';
      deleteForMeOption.textContent = '🗑️ Delete for me';
      deleteForMeOption.onmouseover = () => deleteForMeOption.style.background = 'rgba(255,107,107,0.1)';
      deleteForMeOption.onmouseout = () => deleteForMeOption.style.background = 'transparent';
      deleteForMeOption.onclick = (e) => {
        e.stopPropagation();
        console.log('Delete for me clicked for messageId:', messageId);
        if (confirm('Delete this message from your view?')) {
          deleteForMeFn(messageId, msgWrapper);
        }
        menu.remove();
      };
      menu.appendChild(deleteForMeOption);
    }
    
    document.body.appendChild(menu);
    currentContextMenu = menu;
  });
  
  // Close context menu when clicking elsewhere
  document.addEventListener('click', () => {
    if (currentContextMenu) currentContextMenu.remove();
  });

  if (fileInput) {
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const recipientId = window.currentConversationWith;
      const groupId = window.currentGroupId;
      if (!recipientId && !groupId) {
        alert('Select a conversation or group first');
        return;
      }

      const formData = new FormData();
      formData.append('file', file);
      if (recipientId) formData.append('recipient_id', recipientId);
      if (groupId) formData.append('group_id', groupId);

      try {
        const response = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + getToken() },
          body: formData
        });
        const result = await response.json();
        if (result.ok) {
          // If uploading to a group, prefer emitting a groupMessage
          if (groupId) {
            if (window.socket && window.socket.connected) {
              window.socket.emit('groupMessage', { group_id: groupId, text: `📎 ${result.fileName}`, file_url: result.fileUrl });
            } else {
              // Cannot reliably persist group messages via REST currently
              alert('File uploaded but cannot send to group while offline. Please reconnect to send.');
            }
          } else {
            // Private message flow
            if (window.socket && window.socket.connected) {
              window.socket.emit('privateMessage', { recipient_id: recipientId, text: `📎 ${result.fileName}`, file_url: result.fileUrl });
            } else {
              // Fallback to REST for private messages
              try {
                await fetch('/api/message', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
                  body: JSON.stringify({ recipient_id: recipientId, text: `📎 ${result.fileName}`, file_url: result.fileUrl })
                });
              } catch (err) {
                console.error('Failed to send file via REST', err);
              }
            }
          }
        } else {
          alert('Upload failed: ' + result.error);
        }
      } catch (err) {
        console.error('Upload error:', err);
        alert('Upload error');
      }

      fileInput.value = '';
    });
  }

  // Search conversations functionality
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      const query = e.target.value.toLowerCase().trim();
      
      if (!query) {
        // Show all conversations if search is empty
        renderConversations(allConversations);
        return;
      }
      
      // Filter conversations by username or message
      const filtered = allConversations.filter(c => 
        c.username.toLowerCase().includes(query) || 
        (c.message && c.message.toLowerCase().includes(query))
      );
      
      renderConversations(filtered);
    });
  }

  // Create floating "New messages" indicator
  let newMessagesBtn = document.getElementById('newMessagesBtn');
  if (!newMessagesBtn) {
    newMessagesBtn = document.createElement('div');
    newMessagesBtn.id = 'newMessagesBtn';
    newMessagesBtn.className = 'new-messages-indicator';
    newMessagesBtn.innerHTML = '<span class="dot"></span><span id="newMsgText">New messages</span>';
    document.body.appendChild(newMessagesBtn);
  }

  // Clicking the indicator scrolls to bottom and hides it
  newMessagesBtn.addEventListener('click', () => {
    const chatWindow = document.getElementById('chatWindow');
    if (chatWindow) {
      chatWindow.scrollTop = chatWindow.scrollHeight;
    }
    hideNewMessagesIndicator();
    // clear unread for current conv
    if (window.currentConversationWith) clearUnread(window.currentConversationWith);
  });

  // Clear unread when user scrolls to bottom of chatWindow
  const chatWindow = document.getElementById('chatWindow');
  if (chatWindow) {
    chatWindow.addEventListener('scroll', () => {
      const threshold = 60;
      const atBottom = chatWindow.scrollHeight - chatWindow.clientHeight - chatWindow.scrollTop <= threshold;
      if (atBottom) {
        hideNewMessagesIndicator();
        if (window.currentConversationWith) clearUnread(window.currentConversationWith);
      }
    });
  }
});

// Expose helpers globally
window.showNewMessagesIndicator = showNewMessagesIndicator;
window.hideNewMessagesIndicator = hideNewMessagesIndicator;