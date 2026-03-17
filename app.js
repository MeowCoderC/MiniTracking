import { loadGames, saveGames, subscribeGames } from "./services/storage.js";
import { createGame } from "./models/gameModel.js";
import { formatTime } from "./utils/timeUtils.js";
import { auth, storage } from "./services/firebase.js";
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged,
  updateProfile,
  updatePassword,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { 
  ref, 
  uploadBytes, 
  getDownloadURL 
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-storage.js";

// ============================================================
// FIX: Custom modal helpers to replace prompt() and confirm()
// Electron blocks native browser dialogs in packaged apps.
// These return Promises and behave the same as the originals.
// ============================================================

const _modal = document.getElementById('customModal');
const _modalMessage = document.getElementById('modalMessage');
const _modalInput = document.getElementById('modalInput');
const _modalOkBtn = document.getElementById('modalOkBtn');
const _modalCancelBtn = document.getElementById('modalCancelBtn');

function showPrompt(message, defaultValue = '') {
  return new Promise((resolve) => {
    _modalMessage.textContent = message;
    _modalInput.style.display = 'block';
    _modalInput.value = defaultValue;
    _modal.style.display = 'flex';
    _modalInput.focus();
    _modalInput.select();

    const cleanup = () => {
      _modal.style.display = 'none';
      _modalOkBtn.removeEventListener('click', onOk);
      _modalCancelBtn.removeEventListener('click', onCancel);
      _modalInput.removeEventListener('keydown', onKey);
    };
    const onOk = () => { cleanup(); resolve(_modalInput.value); };
    const onCancel = () => { cleanup(); resolve(null); };
    const onKey = (e) => {
      if (e.key === 'Enter') onOk();
      if (e.key === 'Escape') onCancel();
    };
    _modalOkBtn.addEventListener('click', onOk);
    _modalCancelBtn.addEventListener('click', onCancel);
    _modalInput.addEventListener('keydown', onKey);
  });
}

function showConfirm(message) {
  return new Promise((resolve) => {
    _modalMessage.textContent = message;
    _modalInput.style.display = 'none';
    _modal.style.display = 'flex';
    _modalOkBtn.focus();

    const cleanup = () => {
      _modal.style.display = 'none';
      _modalOkBtn.removeEventListener('click', onOk);
      _modalCancelBtn.removeEventListener('click', onCancel);
      document.removeEventListener('keydown', onKey);
    };
    const onOk = () => { cleanup(); resolve(true); };
    const onCancel = () => { cleanup(); resolve(false); };
    const onKey = (e) => {
      if (e.key === 'Enter') onOk();
      if (e.key === 'Escape') onCancel();
    };
    _modalOkBtn.addEventListener('click', onOk);
    _modalCancelBtn.addEventListener('click', onCancel);
    document.addEventListener('keydown', onKey);
  });
}

function showAlert(message) {
  return new Promise((resolve) => {
    _modalMessage.textContent = message;
    _modalInput.style.display = 'none';
    _modal.style.display = 'flex';
    _modalCancelBtn.style.display = 'none';
    _modalOkBtn.focus();

    const cleanup = () => {
      _modal.style.display = 'none';
      _modalCancelBtn.style.display = '';
      _modalOkBtn.removeEventListener('click', onOk);
      document.removeEventListener('keydown', onKey);
    };
    const onOk = () => { cleanup(); resolve(); };
    const onKey = (e) => { if (e.key === 'Enter' || e.key === 'Escape') onOk(); };
    _modalOkBtn.addEventListener('click', onOk);
    document.addEventListener('keydown', onKey);
  });
}


let games = []; // Will be loaded from Firestore/LocalStorage
let activeGameId = null; // Manage currently open game detail view
let historyViewMode = "7days"; // '7days', '30days', 'year'
let currentUser = null;
let unsubscribeGames = null; // Firestore real-time listener unsubscribe fn

// AUTHENTICATION LOGIC
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const changePasswordBtn = document.getElementById("changePasswordBtn");
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");
const usernameInput = document.getElementById("usernameInput");
const passwordInput = document.getElementById("passwordInput");
const userInfo = document.getElementById("userInfo");
const userEmailDisplay = document.getElementById("userEmailDisplay");
const mainApp = document.getElementById("mainApp");
const authSection = document.getElementById("authSection");
const authError = document.getElementById("authError");
const addGameBtn = document.getElementById("addGameBtn");
const gameList = document.getElementById("gameList");

onAuthStateChanged(auth, async (user) => {
  if (user) {
    // If listener already running (e.g. token refresh re-fire), just update profile UI and return
    if (unsubscribeGames) {
      currentUser = user;
      return;
    }

    currentUser = user;
    authSection.style.display = "none";
    mainApp.style.display = "block";

    // Set Profile Info
    const avatarImg = document.getElementById("userAvatarImg");
    userEmailDisplay.textContent = user.displayName || user.email.split('@')[0];
    if (user.photoURL) {
      avatarImg.src = user.photoURL;
    } else {
      avatarImg.src = `https://ui-avatars.com/api/?name=${userEmailDisplay.textContent}&background=8b5cf6&color=fff`;
    }

    // One-time sync: if Firestore is empty but localStorage has data, push it up
    const remoteGames = await loadGames(user.uid);
    const localGames = await loadGames(null);
    if (remoteGames.length === 0 && localGames.length > 0) {
      if (await showConfirm("Sync local data to your account?")) {
        await saveGames(user.uid, localGames);
      }
    }

    // Subscribe to real-time Firestore updates.
    // This replaces manual loadGames + render() calls — the snapshot callback
    // is the single source of truth for the UI from now on.
    unsubscribeGames = subscribeGames(user.uid, (updatedGames) => {
      games = updatedGames;
      render();
    });

  } else {
    currentUser = null;
    authSection.style.display = "block";
    mainApp.style.display = "none";

    // Stop listening and clear state
    if (unsubscribeGames) {
      unsubscribeGames();
      unsubscribeGames = null;
    }

    games = [];
    render();
  }
});

// Fixed suffix
const PSEUDO_DOMAIN = "@gmail.com";

loginBtn.onclick = async () => {
  const username = usernameInput.value.trim().toLowerCase();
  const password = passwordInput.value;
  authError.textContent = ""; 

  if (!username) return authError.textContent = "Please enter your username.";
  if (!password) return authError.textContent = "Please enter your password.";

  const pseudoEmail = username + PSEUDO_DOMAIN;

  try {
    loginBtn.textContent = "⌛ Connecting...";
    loginBtn.disabled = true;
    
    // Attempt Login
    try {
      await signInWithEmailAndPassword(auth, pseudoEmail, password);
    } catch (err) {
      // If user not found, Register them
      if (err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
        await createUserWithEmailAndPassword(auth, pseudoEmail, password);
      } else {
        throw err;
      }
    }
  } catch (error) {
    console.error(error);
    if (error.code === 'auth/configuration-not-found') {
      authError.textContent = "Error: Email/Password Auth is disabled in Firebase Console.";
    } else {
      authError.textContent = "Error: " + error.message;
    }
  } finally {
    loginBtn.textContent = "Enter App";
    loginBtn.disabled = false;
  }
};

// Handle Enter key for login
const handleEnterKey = (e) => {
  if (e.key === "Enter") {
    loginBtn.click();
  }
};
usernameInput.addEventListener("keydown", handleEnterKey);
passwordInput.addEventListener("keydown", handleEnterKey);

logoutBtn.onclick = () => signOut(auth);

// PROFILE EDITING
const avatarInput = document.getElementById("avatarInput");
const editNameBtn = document.getElementById("editNameBtn");
const userAvatarImg = document.getElementById("userAvatarImg");

avatarInput.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !currentUser) return;

  const originalSrc = userAvatarImg.src;
  userAvatarImg.style.opacity = "0.5"; // Loading state

  try {
    const storageRef = ref(storage, `users/${currentUser.uid}/avatar`);
    const snapshot = await uploadBytes(storageRef, file);
    const downloadURL = await getDownloadURL(snapshot.ref);
    
    await updateProfile(currentUser, { photoURL: downloadURL });
    userAvatarImg.src = downloadURL;
  } catch (error) {
    console.error("Avatar upload failed:", error);
    await showAlert("Không thể tải ảnh lên. Vui lòng thử lại.");
    userAvatarImg.src = originalSrc;
  } finally {
    userAvatarImg.style.opacity = "1";
    avatarInput.value = ""; // Reset input
  }
});

editNameBtn.onclick = async () => {
  if (!currentUser) return;
  const newName = await showPrompt("Nhập tên hiển thị mới:", currentUser.displayName || "");
  if (newName !== null && newName.trim() !== "") {
    try {
      editNameBtn.textContent = "⌛";
      await updateProfile(currentUser, { displayName: newName.trim() });
      userEmailDisplay.textContent = newName.trim();
    } catch (error) {
      console.error("Update name failed:", error);
      await showAlert("Không thể cập nhật tên.");
    } finally {
      editNameBtn.textContent = "✏️";
    }
  }
};

forgotPasswordBtn.onclick = async () => {
  const username = await showPrompt("Nhập Username (hoặc phần trước @gmail) của tài khoản bạn muốn lấy lại mật khẩu:");
  
  if (!username) return; // User cancelled or left empty
  
  const pseudoEmail = username.trim().toLowerCase() + PSEUDO_DOMAIN;

  try {
    forgotPasswordBtn.textContent = "⌛ Sending...";
    await sendPasswordResetEmail(auth, pseudoEmail);
    await showAlert(`Đã gửi email khôi phục mật khẩu đến: ${pseudoEmail}\n\nVui lòng kiểm tra Hộp thư đến (hoặc thư mục Spam) của email này để đặt lại mật khẩu của bạn.`);
  } catch (error) {
    console.error("Password reset error:", error);
    if (error.code === 'auth/user-not-found') {
      await showAlert("Tài khoản này không tồn tại trên hệ thống!");
    } else {
      await showAlert("Lỗi: " + error.message);
    }
  } finally {
    forgotPasswordBtn.textContent = "Forgot password?";
  }
};

changePasswordBtn.onclick = async () => {
  if (!currentUser) return;
  const newPassword = await showPrompt("Nhập mật khẩu MỚI của bạn (ít nhất 6 ký tự):");
  
  if (newPassword === null) return; // User cancelled
  if (newPassword.length < 6) {
    await showAlert("Mật khẩu quá ngắn! Firebase yêu cầu ít nhất 6 ký tự.");
    return;
  }

  try {
    changePasswordBtn.textContent = "⌛ Updating...";
    await updatePassword(currentUser, newPassword);
    await showAlert("Đổi mật khẩu thành công! Hãy lưu lại mật khẩu mới nhé.");
  } catch (error) {
    console.error("Password update error:", error);
    if (error.code === 'auth/requires-recent-login') {
      await showAlert("Để bảo mật, vui lòng Đăng xuất -> Đăng nhập lại rồi mới đổi mật khẩu nhé!");
    } else {
      await showAlert("Lỗi đổi mật khẩu: " + error.message);
    }
  } finally {
    changePasswordBtn.textContent = "🔑 Change Password";
  }
};

// CREATE GAME
addGameBtn.onclick = async () => {
  if (!currentUser) {
    await showAlert("Please login to create games!");
    return;
  }
  const name = await showPrompt("Enter game name:");
  if (!name) return;

  games.push(createGame(name));
  render(); // Optimistic update — show immediately
  saveGames(currentUser.uid, games); // Save in background
};

// TIMER REALTIME
setInterval(updateTimers, 1000);

async function updateTimers() {
  let needsSave = false;
  games.forEach(game => {
    if (game.isPlaying) {
      const delta = Math.floor((Date.now() - game.startTime) / 1000);
      const displayTime = game.totalTime + delta;
      const timeElements = document.querySelectorAll(`.time[data-id="${game.id}"]`);
      timeElements.forEach(el => {
        el.textContent = `⏱ ${formatTime(displayTime)}`;
      });
    }
  });
}

// RENDER UI
function render() {
  gameList.innerHTML = "";

  if (activeGameId) {
    renderDetailView();
  } else {
    renderHomeView();
  }
}

function renderHomeView() {
  addGameBtn.style.display = "flex";
  
  games.forEach(game => {
    const div = document.createElement("div");
    div.className = "game card-view";
    div.dataset.id = game.id;

    let displayTime = game.totalTime;
    if (game.isPlaying) {
      const delta = Math.floor((Date.now() - game.startTime) / 1000);
      displayTime += delta;
    }

    const time = formatTime(displayTime);
    const pendingTasks = (game.tasks || []).filter(t => !t.isDone).slice(0, 3);

    div.innerHTML = `
      <div class="card-bg-overlay" style="${game.bgImage ? `background-image: url(${game.bgImage})` : ''}"></div>
      <div class="card-content">
        <h3>
          ${game.name}
          <div class="card-actions">
            <button data-id="${game.id}" class="rename-btn">✏️</button>
            <button data-id="${game.id}" class="delete-game-btn">🗑️</button>
          </div>
        </h3>

        <p data-id="${game.id}" class="time">⏱ ${time}</p>

        <button data-id="${game.id}" class="play-btn">
          ${game.isPlaying ? "Stop" : "Play"}
        </button>

        <div class="mini-tasks">
          ${pendingTasks.map(t => `<div class="mini-task">• ${t.title}</div>`).join("")}
          ${(game.tasks || []).filter(t => !t.isDone).length > 3 ? '<div class="more-link">... and more</div>' : ""}
        </div>
      </div>
    `;

    gameList.appendChild(div);
  });
}

function renderDetailView() {
  const game = games.find(g => g.id === activeGameId);
  if (!game) {
    activeGameId = null;
    render();
    return;
  }

  addGameBtn.style.display = "none";

  const div = document.createElement("div");
  div.className = "game detail-view";

  let displayTime = game.totalTime;
  if (game.isPlaying) {
    const delta = Math.floor((Date.now() - game.startTime) / 1000);
    displayTime += delta;
  }

  const time = formatTime(displayTime);

  div.innerHTML = `
    <button class="back-btn">← Back</button>
    
    <div class="split-detail-container">
      <div class="detail-game-section" style="${game.bgImage ? `background-image: url(${game.bgImage})` : ''}">
        <div class="game-info-overlay">
          <div class="detail-header">
            <h2>${game.name}</h2>
            <button data-id="${game.id}" class="rename-btn">✏️</button>
          </div>

          <p data-id="${game.id}" class="time">⏱ ${time}</p>

          <div class="game-controls">
            <button data-id="${game.id}" class="play-btn primary-action">
              ${game.isPlaying ? "Stop" : "Play"}
            </button>
            <button data-id="${game.id}" class="change-bg-btn">🖼 Change BG</button>
            <input type="file" id="bgInput" accept="image/*" style="display: none;" />
          </div>
        </div>
      </div>

      <div class="detail-tasks-section">
        <div class="section-header">
          <h4>Tasks</h4>
        </div>
        <div class="task-list">
          ${(game.tasks || []).map((t, i) => `
            <div class="task">
              <input type="checkbox" data-id="${game.id}" data-index="${i}" class="task-check"
                ${t.isDone ? "checked" : ""}/>
              <span style="${t.isDone ? 'text-decoration: line-through; opacity: 0.6' : ''}">${t.title}</span>
              <button data-id="${game.id}" data-index="${i}" class="delete-task-btn">❌</button>
            </div>
          `).join("")}
        </div>

        <div class="task-input-group">
          <input data-id="${game.id}" class="task-input" placeholder="New task..." />
          <button data-id="${game.id}" class="add-task-btn">Add</button>
        </div>
      </div>
    </div>
    
    <div class="history-chart-section">
      <div class="chart-header">
        <h4>Play History</h4>
        <select class="history-filter" data-id="${game.id}">
          <option value="7days" ${historyViewMode === '7days' ? 'selected' : ''}>L. 7 Days</option>
          <option value="30days" ${historyViewMode === '30days' ? 'selected' : ''}>L. 30 Days</option>
          <option value="year" ${historyViewMode === 'year' ? 'selected' : ''}>This Year</option>
          <option value="allTime" ${historyViewMode === 'allTime' ? 'selected' : ''}>All Time</option>
        </select>
      </div>
      <div class="chart-container">
        ${generateChartHTML(game.history || [])}
      </div>
    </div>
  `;

  gameList.appendChild(div);
}

// Hàm hỗ trợ tạo HTML cho biểu đồ
function generateChartHTML(history) {
  if (history.length === 0) return `<p class="no-data">No history found.</p>`;

  let dataPoints = [];
  const now = new Date();

  // Xử lý dữ liệu dựa trên historyViewMode
  if (historyViewMode === "7days" || historyViewMode === "30days") {
    const days = historyViewMode === "7days" ? 7 : 30;
    
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split("T")[0]; // YYYY-MM-DD
      
      const record = history.find(h => h.date === dateStr);
      dataPoints.push({
        label: i === 0 ? "Today" : `${d.getDate()}/${d.getMonth()+1}`,
        duration: record ? record.duration : 0
      });
    }
  } else if (historyViewMode === "year") {
    // Nhóm theo 12 tháng của năm hiện tại
    const currentYear = now.getFullYear();
    const months = Array.from({ length: 12 }, () => 0);
    
    history.forEach(h => {
      const [y, m] = h.date.split("-");
      if (Number(y) === currentYear) {
        months[Number(m) - 1] += h.duration;
      }
    });

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    dataPoints = months.map((dur, idx) => ({
      label: monthNames[idx],
      duration: dur
    }));
  } else if (historyViewMode === "allTime") {
    // Nhóm theo Năm
    const yearMap = {};
    history.forEach(h => {
      const y = h.date.split("-")[0];
      if (!yearMap[y]) yearMap[y] = 0;
      yearMap[y] += h.duration;
    });

    const sortedYears = Object.keys(yearMap).sort();
    if (sortedYears.length === 0) {
      dataPoints = [{ label: now.getFullYear().toString(), duration: 0 }];
    } else {
      dataPoints = sortedYears.map(y => ({
        label: y,
        duration: yearMap[y]
      }));
    }
  }

  // Tìm giá trị lớn nhất để căn chiều cao
  const maxDuration = Math.max(...dataPoints.map(dp => dp.duration));
  if (maxDuration === 0) return `<p class="no-data">No recorded time in this period.</p>`;

  // Tạo thanh HTML
  return dataPoints.map(dp => {
    const heightPercent = (dp.duration / maxDuration) * 100;
    
    // Format duration nhỏ để hiển thị (ví dụ >60 thì thành giờ, phút)
    let timeLabel = "";
    if (dp.duration > 0) {
      if (dp.duration < 60) timeLabel = `${dp.duration}s`;
      else if (dp.duration < 3600) timeLabel = `${Math.floor(dp.duration/60)}m`;
      else timeLabel = `${(dp.duration/3600).toFixed(1)}h`;
    }

    return `
      <div class="bar-wrapper" title="${formatTime(dp.duration)}">
        <div class="bar-value">${timeLabel}</div>
        <div class="bar" style="height: ${Math.max(heightPercent, 2)}%;"></div>
        <div class="bar-label">${dp.label}</div>
      </div>
    `;
  }).join("");
}

// 🎯 EVENT DELEGATION (QUAN TRỌNG)
gameList.addEventListener("click", async (e) => {
  const target = e.target;

  // BACK BUTTON
  const backBtn = target.closest(".back-btn");
  if (backBtn) {
    activeGameId = null;
    render();
    return;
  }

  // PLAY / STOP
  const playBtn = target.closest(".play-btn");
  if (playBtn) {
    const id = Number(playBtn.dataset.id);
    togglePlay(id);
    return;
  }

  // RENAME
  const renameBtn = target.closest(".rename-btn");
  if (renameBtn) {
    const id = Number(renameBtn.dataset.id);
    renameGame(id);
    return;
  }

  // ADD TASK
  const addTaskBtn = target.closest(".add-task-btn");
  if (addTaskBtn) {
    const id = Number(addTaskBtn.dataset.id);
    const input = document.querySelector(`.task-input[data-id="${id}"]`);
    const text = input.value.trim();
    if (!text) return;

    const game = games.find(g => g.id === id);
    if (!game.tasks) game.tasks = [];
    game.tasks.push({ title: text, isDone: false });
    input.value = "";
    render(); // Optimistic update
    saveGames(currentUser.uid, games);
    return;
  }

  // DELETE GAME CARD
  const deleteGameBtn = target.closest(".delete-game-btn");
  if (deleteGameBtn) {
    const id = Number(deleteGameBtn.dataset.id);
    if (await showConfirm("Are you sure you want to delete this whole game card?")) {
      games = games.filter(g => g.id !== id);
      if (activeGameId === id) activeGameId = null;
      render(); // Optimistic update
      saveGames(currentUser.uid, games);
    }
    return;
  }

  // DELETE TASK
  const deleteBtn = target.closest(".delete-task-btn");
  if (deleteBtn) {
    if (await showConfirm("Are you sure you want to delete this task?")) {
      const id = Number(deleteBtn.dataset.id);
      const index = Number(deleteBtn.dataset.index);
      const game = games.find(g => g.id === id);
      if (game && game.tasks) {
        game.tasks.splice(index, 1);
        render(); // Optimistic update
        saveGames(currentUser.uid, games);
      }
    }
    return;
  }

  // CHANGE BACKGROUND
  const changeBgBtn = target.closest(".change-bg-btn");
  if (changeBgBtn) {
    document.getElementById("bgInput").click();
    return;
  }

  // CLICK CARD TO OPEN
  const card = target.closest(".card-view");
  if (card && !target.closest("button") && !target.closest("input")) {
    activeGameId = Number(card.dataset.id);
    render();
  }
});

// FILE UPLOAD AND SELECT HANDLER
gameList.addEventListener("change", async (e) => {
  // HISTORY FILTER
  if (e.target.classList.contains("history-filter")) {
    historyViewMode = e.target.value;
    render();
    return;
  }

  // BACKGROUND UPLOAD
  if (e.target.id === "bgInput") {
    const file = e.target.files[0];
    if (!file || !currentUser) return;

    // Show loading indicator
    const btn = document.querySelector(".change-bg-btn");
    const originalText = btn.textContent;
    btn.textContent = "⌛ Uploading...";
    btn.disabled = true;

    try {
      const storageRef = ref(storage, `users/${currentUser.uid}/bgs/${activeGameId}_${Date.now()}`);
      const snapshot = await uploadBytes(storageRef, file);
      const downloadURL = await getDownloadURL(snapshot.ref);
      
      const game = games.find(g => g.id === activeGameId);
      if (game) {
        game.bgImage = downloadURL;
        await saveGames(currentUser.uid, games);
        render();
      }
    } catch (error) {
      console.error("Upload failed:", error);
      await showAlert("Upload failed. Please try again.");
    } finally {
      btn.textContent = originalText;
      btn.disabled = false;
    }
  }
});

// ✔ CHECK TASK
gameList.addEventListener("change", async (e) => {
  if (e.target.classList.contains("task-check")) {
    const id = Number(e.target.dataset.id);
    const index = Number(e.target.dataset.index);

    const game = games.find(g => g.id === id);
    game.tasks[index].isDone = e.target.checked;

    await saveGames(currentUser.uid, games);
  }
});

// PLAY / STOP
async function togglePlay(id) {
  const game = games.find(g => g.id === id);
  if (!game) return;

  if (!game.isPlaying) {
    game.isPlaying = true;
    game.startTime = Date.now();
  } else {
    const delta = Math.floor((Date.now() - game.startTime) / 1000);
    game.totalTime += delta;
    game.isPlaying = false;

    const today = new Date().toISOString().split("T")[0];
    let entry = game.history.find(h => h.date === today);
    if (!entry) {
      entry = { date: today, duration: 0 };
      game.history.push(entry);
    }
    entry.duration += delta;
  }

  render(); // Optimistic update — show Play/Stop change immediately
  saveGames(currentUser.uid, games);
}

// RENAME
async function renameGame(id) {
  const game = games.find(g => g.id === id);
  if (!game) return;

  const newName = await showPrompt("Enter new name:", game.name);
  if (!newName) return;

  game.name = newName;
  render(); // Optimistic update
  saveGames(currentUser.uid, games);
}

// AUTO-START TOGGLE
const autoStartCheckbox = document.getElementById("autoStartCheckbox");
if (window.electronAPI && autoStartCheckbox) {
  window.electronAPI.getAutoStart().then((isEnabled) => {
    autoStartCheckbox.checked = isEnabled;
  });

  autoStartCheckbox.addEventListener("change", (e) => {
    window.electronAPI.setAutoStart(e.target.checked);
  });
}

// SAVE ON APP CLOSE — ghi lại thời gian của các game đang Play khi đóng app
window.addEventListener("beforeunload", () => {
  if (!currentUser) return;

  let hasPlayingGame = false;
  games.forEach(game => {
    if (game.isPlaying) {
      hasPlayingGame = true;
      const delta = Math.floor((Date.now() - game.startTime) / 1000);
      game.totalTime += delta;
      game.isPlaying = false;
      game.startTime = null;

      const today = new Date().toISOString().split("T")[0];
      let entry = game.history.find(h => h.date === today);
      if (!entry) {
        entry = { date: today, duration: 0 };
        game.history.push(entry);
      }
      entry.duration += delta;
    }
  });

  if (hasPlayingGame) {
    // saveGames là async nhưng beforeunload cho phép fire-and-forget
    saveGames(currentUser.uid, games);
  }
});

render();