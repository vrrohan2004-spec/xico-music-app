// Aether AI Music — Interactive App Controller & State Store

(function () {
  const DATA = window.AETHER_DATA;
  const AUDIO = window.AetherAudio;
  const STORAGE_KEY = 'xico_music_state_v2';

  const DEFAULT_STATE = {
    userName: 'Maya',
    userPhoto: '',
    favorites: ['aasamalli'],
    recentIds: ['aasamalli', 'aasa-kooda', 'mudhal-nee-mudivum-nee', 'kalyani', 'radhimaa', 'aeroplane'],
    customPlaylists: [
      { id: 'pl-my-indie', name: 'My Favorites', trackIds: ['aasamalli', 'aasa-kooda', 'mudhal-nee-mudivum-nee'] }
    ],
    chatHistory: [
      { role: 'user', text: 'Play some peaceful Tamil indie songs.' },
      {
        role: 'ai',
        text: 'Here are the top Tamil indie songs from your Xico mix — tap Play Now on any track!',
        trackIds: ['aasamalli', 'aasa-kooda', 'mudhal-nee-mudivum-nee'],
      },
    ],
    stats: { plays: 0, secondsListened: 0 },
    settings: { spatial: true, volume: 0.78 },
    notificationsRead: false,
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        stats: { ...DEFAULT_STATE.stats, ...(parsed.stats || {}) },
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) },
      };
    } catch (_) {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  const state = loadState();
  const LOCAL_DB = window.AetherLocalDB;
  let localTracks = []; // Persisted in IndexedDB via localdb.js (audioUrl created at runtime)
  let pendingUploadFiles = [];
  let pendingCoverDataUrl = '';
  let editingTrackId = null;

  let currentView = 'home';
  let activeMood = 'all';
  let currentContextName = 'Tamil Indie Hits';
  let queue = DATA.tracks.map(t => t.id);
  let currentTrackId = DATA.tracks[0].id;
  let isShuffle = false;
  let repeatMode = 'off'; // 'off' | 'all' | 'one'
  let isPlayerOpen = false;
  let videoCanvasEnabled = true;
  let activeYtId = '';
  let isYtAudioActive = false;
  let ytIsPlaying = false;
  let ytStartWall = 0;
  let ytOffsetSec = 0;
  let ytErrorForId = '';
  const isTrackPlaying = () => (isYtAudioActive ? ytIsPlaying : AUDIO.isPlaying);
  const hasActiveTrack = () => (isYtAudioActive ? Boolean(activeYtId) : Boolean(AUDIO.currentTrack));
  const getActiveTime = () => {
    if (isYtAudioActive) {
      if (!ytIsPlaying) return ytOffsetSec;
      return ytOffsetSec + (performance.now() - ytStartWall) / 1000;
    }
    return AUDIO.getCurrentTime();
  };
  const getActiveDuration = () => {
    const t = findTrack(currentTrackId);
    if (isYtAudioActive) return t?.duration || 210;
    return AUDIO.getDuration();
  };
  let sleepTimerId = null;
  let sleepMinutesLeft = 0;
  let uiTicker = null;
  let vizFrame = null;
  let toastTimer = null;

  // Helpers
  const $ = (id) => document.getElementById(id);
  const allTracks = () => [...DATA.tracks, ...localTracks];
  const findTrack = (id) => allTracks().find(t => t.id === id) || DATA.tracks[0];
  const fmtTime = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, '0')}`;
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const esc = (str) => String(str || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-show'), 2300);
  }

  function getGreeting() {
    const h = new Date().getHours();
    const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return `${part}, ${state.userName || 'Maya'}`;
  }

  const fmtSize = (bytes) => {
    const b = Number(bytes || 0);
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return `${b} B`;
  };

  function isAudioFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith('audio/')) return true;
    return /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i.test(file.name || '');
  }

  function parseFileName(name) {
    const base = String(name || 'Untitled Song').replace(/\.[^/.]+$/, '').replace(/_/g, ' ').trim();
    const parts = base.split(/\s*[-–—]\s*/);
    if (parts.length >= 2 && parts[0].length < 40 && parts[1].length < 60) {
      return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
    }
    return { artist: 'Local Artist', title: base || 'Untitled Song' };
  }

  function readAudioDuration(url) {
    return new Promise((resolve) => {
      const a = new Audio();
      a.preload = 'metadata';
      const done = (val) => {
        clearTimeout(timer);
        resolve(val && isFinite(val) && val > 0 ? Math.round(val) : 240);
      };
      const timer = setTimeout(() => done(240), 3500);
      a.addEventListener('loadedmetadata', () => done(a.duration), { once: true });
      a.addEventListener('error', () => done(240), { once: true });
      a.src = url;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  function recordToTrack(rec) {
    const url = rec.blob ? URL.createObjectURL(rec.blob) : (rec.audioUrl || '');
    const dur = rec.duration || 240;
    return {
      id: rec.id,
      title: rec.title || 'Untitled Song',
      artist: rec.artist || 'Local Artist',
      album: rec.album || 'My Uploads',
      duration: dur,
      durationLabel: fmtTime(dur),
      cover: rec.coverDataUrl || 'assets/images/app-icon-512.png',
      audioUrl: url,
      fileSize: rec.fileSize || (rec.blob ? rec.blob.size : 0),
      addedAt: rec.addedAt || Date.now(),
      isLocal: true,
      moods: ['all', 'local'],
      tag: 'Uploaded',
      tagTone: 'secondary',
      quality: 'Local Audio',
      lyrics: [`Playing "${rec.title || 'Local Song'}" from your device`, rec.artist || 'My Uploads'],
    };
  }

  async function hydrateLocalTracks() {
    if (!LOCAL_DB) return;
    try {
      const rows = await LOCAL_DB.getAllTracks();
      localTracks = rows.map(recordToTrack);
      if (currentView === 'library') renderLibrary();
      if (currentView === 'explore') renderExplore();
    } catch (_) {}
  }

  function updateGreetingAndProfile() {
    $('greeting-title').textContent = getGreeting();
    $('profile-display-name').textContent = state.userName || 'Maya';
    $('profile-name-input').value = state.userName || 'Maya';
    const avatarSrc = state.userPhoto || 'assets/images/avatar-maya.png';
    if ($('profile-avatar-img')) $('profile-avatar-img').src = avatarSrc;
    if ($('header-avatar-img')) $('header-avatar-img').src = avatarSrc;
    if ($('remove-photo-btn')) $('remove-photo-btn').hidden = !state.userPhoto;
    $('stat-plays').textContent = state.stats.plays;
    $('stat-favs').textContent = state.favorites.length;
    $('stat-mins').textContent = Math.floor((state.stats.secondsListened || 0) / 60);
    $('toggle-spatial').setAttribute('aria-checked', String(state.settings.spatial));
    $('volume-slider').value = state.settings.volume;
    $('volume-pct').textContent = `${Math.round(state.settings.volume * 100)}%`;
    $('player-spatial-footer').textContent = state.settings.spatial
      ? 'Spatial Audio Active · 3D Drift'
      : 'Stereo Direct Mode';
    if (state.notificationsRead) $('notif-dot').hidden = true;
  }

  function syncHeroVideoPlayback() {
    const hv = $('hero-video-bg');
    if (!hv) return;
    if (currentView === 'home' && !isPlayerOpen) {
      hv.muted = true;
      hv.playsInline = true;
      hv.play().catch(() => {});
    } else {
      hv.pause();
    }
  }

  // Navigation
  function navigate(view) {
    currentView = view;
    ['home', 'explore', 'chat', 'library', 'podcasts', 'artist', 'likes', 'settings', 'profile'].forEach(v => {
      const el = $(`view-${v}`);
      if (el) el.hidden = v !== view;
    });
    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.setAttribute('aria-selected', String(tab.dataset.nav === view));
    });
    document.querySelectorAll('#header-filter-pills .hf-pill').forEach(p => {
      const match = (view === 'podcasts' && p.dataset.hfilter === 'podcasts') ||
                    (view === 'explore' && p.dataset.hfilter === 'music') ||
                    (view === 'home' && p.dataset.hfilter === 'all');
      if (view === 'podcasts' || view === 'explore' || view === 'home') {
        p.classList.toggle('is-active', match);
        p.setAttribute('aria-selected', String(match));
      }
    });
    $('chat-composer-wrap').hidden = view !== 'chat';
    updateMiniPlayerVisibility();
    $('shell-scroll').scrollTop = 0;
    if (view === 'library') renderLibrary();
    if (view === 'likes') renderLikesPage();
    if (view === 'explore') renderExplore();
    if (view === 'podcasts') renderPodcasts();
    if (view === 'chat') {
      renderChat();
      setTimeout(() => { $('shell-scroll').scrollTop = $('shell-scroll').scrollHeight; }, 40);
    }
    if (view === 'profile') updateGreetingAndProfile();
    syncHeroVideoPlayback();
  }

  // Dedicated Podcasts Page Renderer
  const PODCAST_SHOWS = [
    { id: 'pod-midnight', title: 'Midnight Sound Stories', host: 'Xico Originals', epCount: '12 eps', cover: 'assets/images/moods/mood-night.jpg', trackId: 'aasamalli' },
    { id: 'pod-tamil', title: 'Tamil Indie Unplugged', host: 'Studio Chennai', epCount: '18 eps', cover: 'assets/images/moods/mood-tamil.jpg', trackId: 'radhimaa' },
    { id: 'pod-calm', title: 'Quiet Focus Talks', host: 'ROHAN Sessions', epCount: '9 eps', cover: 'assets/images/moods/mood-peaceful.jpg', trackId: 'mudhal-nee-mudivum-nee' },
    { id: 'pod-vibe', title: 'Beats & Synths Lab', host: 'Sound Design Weekly', epCount: '15 eps', cover: 'assets/images/moods/mood-vibe.jpg', trackId: 'faded' },
  ];

  const PODCAST_EPISODES = [
    { ep: 'EP 12', title: 'Inside Tamil Indie Melodies & Lo-Fi Mixing', show: 'Tamil Indie Unplugged', dur: '34:20', cover: 'assets/images/moods/mood-tamil.jpg', trackId: 'aasa-kooda' },
    { ep: 'EP 11', title: 'How Spatial Reverb Builds Emotion at 2 AM', show: 'Midnight Sound Stories', dur: '28:15', cover: 'assets/images/moods/mood-night.jpg', trackId: 'mudhal-nee-mudivum-nee' },
    { ep: 'EP 10', title: 'Electronic Drops & Minimal Vocal Hooks', show: 'Beats & Synths Lab', dur: '41:05', cover: 'assets/images/moods/mood-vibe.jpg', trackId: 'alone' },
    { ep: 'EP 09', title: 'Calm Minds: Soundscapes for Deep Work', show: 'Quiet Focus Talks', dur: '22:40', cover: 'assets/images/moods/mood-peaceful.jpg', trackId: 'pesamale' },
  ];

  function renderPodcasts() {
    const showsRow = $('podcasts-shows-row');
    if (showsRow) {
      showsRow.innerHTML = '';
      PODCAST_SHOWS.forEach(sh => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'lib-square-card';
        card.innerHTML = `
          <div class="lib-art">
            <img class="lib-cover-single" src="${esc(sh.cover)}" alt="${esc(sh.title)}" loading="lazy" />
            <span class="lib-corner-badge" aria-hidden="true">
              <span class="material-symbols-outlined icon-filled">podcasts</span>
            </span>
          </div>
          <div class="lib-eyebrow">${esc(sh.epCount)}</div>
          <div class="lib-card-title">${esc(sh.title)}</div>
          <div class="pod-card-host">${esc(sh.host)}</div>
        `;
        card.addEventListener('click', () => {
          playTrack(sh.trackId, { context: sh.title, openPlayer: true });
          showToast(`Playing featured audio · ${sh.title}`);
        });
        showsRow.appendChild(card);
      });
    }

    const epList = $('podcasts-episodes-list');
    if (epList) {
      epList.innerHTML = '';
      PODCAST_EPISODES.forEach(ep => {
        const row = document.createElement('div');
        row.className = 'album-row';
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        row.style.cursor = 'pointer';
        row.innerHTML = `
          <div class="artist-row-left" style="flex:1; min-width:0;">
            <img src="${esc(ep.cover)}" alt="${esc(ep.title)}" loading="lazy" />
            <div class="track-info">
              <div class="track-title">${esc(ep.title)}</div>
              <div class="track-sub">${esc(ep.ep)} · ${esc(ep.show)}</div>
            </div>
          </div>
          <div class="track-trailing">
            <span class="track-duration">${esc(ep.dur)}</span>
          </div>
        `;
        row.addEventListener('click', () => {
          playTrack(ep.trackId, { context: ep.show, openPlayer: true });
        });
        epList.appendChild(row);
      });
    }

    const heroBtn = $('pod-hero-play-btn');
    if (heroBtn && !heroBtn.dataset.bound) {
      heroBtn.dataset.bound = '1';
      heroBtn.addEventListener('click', () => {
        playTrack('aasamalli', { context: 'Midnight Sound Stories', openPlayer: true });
      });
    }
  }

  function updateMiniPlayerVisibility() {
    const active = hasActiveTrack();
    const npPill = $('header-now-playing');
    if (npPill) {
      npPill.classList.toggle('is-hidden', !active);
      npPill.setAttribute('aria-hidden', String(!active));
    }
    const show = active && currentView !== 'chat';
    $('mini-player').hidden = !show;
  }

  // Track Row Builder
  function buildTrackRow(track, options = {}) {
    const isActive = track.id === currentTrackId;
    const isPlayingHere = isActive && isTrackPlaying();
    const isFav = state.favorites.includes(track.id);
    const btn = document.createElement('div');
    btn.className = `track-row${isActive ? ' is-active' : ''}`;
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');
    btn.innerHTML = `
      <img class="track-cover" src="${esc(track.cover)}" alt="${esc(track.title)} cover" />
      <div class="track-info">
        <div class="track-title">${esc(track.title)}</div>
        <div class="track-sub">${esc(track.artist)}${options.showAlbum ? ' · ' + esc(track.album) : ''}</div>
      </div>
      <div class="track-trailing">
        ${options.allowManage ? `
          <button type="button" class="mini-action-btn" data-edit-id="${esc(track.id)}" aria-label="Edit ${esc(track.title)}">
            <span class="material-symbols-outlined" style="font-size:18px;">edit</span>
          </button>
          <button type="button" class="mini-action-btn" data-del-local="${esc(track.id)}" aria-label="Delete ${esc(track.title)}">
            <span class="material-symbols-outlined" style="font-size:18px;">delete</span>
          </button>
        ` : ''}
        ${options.showFav ? `
          <button type="button" class="mini-action-btn ${isFav ? 'is-fav' : ''}" data-fav-id="${esc(track.id)}" aria-label="Favorite ${esc(track.title)}">
            <span class="material-symbols-outlined ${isFav ? 'icon-filled' : ''}" style="font-size:19px;">favorite</span>
          </button>
        ` : `<span class="track-duration">${esc(track.durationLabel || fmtTime(track.duration))}</span>`}
        <span class="material-symbols-outlined icon-filled track-play-icon" aria-hidden="true">
          ${isPlayingHere ? 'pause_circle' : 'play_circle'}
        </span>
      </div>
    `;
    btn.addEventListener('click', (e) => {
      const favBtn = e.target.closest('[data-fav-id]');
      if (favBtn) {
        e.stopPropagation();
        toggleFavorite(favBtn.dataset.favId);
        return;
      }
      const editBtn = e.target.closest('[data-edit-id]');
      if (editBtn) {
        e.stopPropagation();
        openEditLocalTrackSheet(editBtn.dataset.editId);
        return;
      }
      const delBtn = e.target.closest('[data-del-local]');
      if (delBtn) {
        e.stopPropagation();
        deleteLocalTrack(delBtn.dataset.delLocal);
        return;
      }
      playTrack(track.id, { context: options.context || currentContextName, newQueue: options.queueIds, openPlayer: Boolean(options.openPlayer) });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        btn.click();
      }
    });
    return btn;
  }

  // Render Home — Reference Layout (Square Vinyl Disc Cards + Circle Playlist Cards)
  function renderHome() {
    const recentList = $('recent-tracks-list');
    recentList.innerHTML = '';
    const recentSource = [...state.recentIds, ...DATA.tracks.map(t => t.id)];
    const uniqueRecentIds = [...new Set(recentSource)].slice(0, 6);
    uniqueRecentIds.map(findTrack).forEach(t => {
      const isActive = t.id === currentTrackId;
      const isPlayingHere = isActive && isTrackPlaying();
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `release-card${isActive ? ' is-active' : ''}${isPlayingHere ? ' is-playing' : ''}`;
      card.setAttribute('aria-label', `Play ${t.title} by ${t.artist}`);
      card.innerHTML = `
        <div class="release-cover-wrap">
          <img src="${esc(t.cover)}" alt="${esc(t.title)}" />
        </div>
        <div class="release-title">${esc(t.title)}</div>
        <div class="release-artist">${esc(t.artist)}</div>
      `;
      card.addEventListener('click', () => {
        if (isActive && hasActiveTrack()) {
          togglePlayPause();
        } else {
          playTrack(t.id, { context: 'Recently Played', openPlayer: false });
        }
      });
      recentList.appendChild(card);
    });

    const plGrid = $('playlists-grid');
    plGrid.innerHTML = '';
    DATA.playlists.forEach(pl => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'circle-pl-card';
      card.setAttribute('aria-label', `Open playlist ${pl.title}`);
      card.innerHTML = `
        <div class="circle-pl-wrap">
          <img src="${esc(pl.cover)}" alt="${esc(pl.title)}" />
        </div>
        <div class="circle-pl-title">${esc(pl.title)}</div>
        <div class="circle-pl-meta">${esc(pl.trackCountLabel)}</div>
      `;
      card.addEventListener('click', () => openPlaylistSheet(pl));
      plGrid.appendChild(card);
    });

    const artistsList = $('artists-list');
    artistsList.innerHTML = '';
    DATA.artists.forEach((artist, i) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'artist-row';
      row.innerHTML = `
        <div class="artist-row-left">
          <img class="artist-avatar ${artist.ring}" src="${esc(artist.avatar)}" alt="${esc(artist.name)}" />
          <div class="track-info">
            <div class="track-title">${esc(artist.name)}</div>
            <div class="track-sub">${esc(artist.meta)}</div>
          </div>
        </div>
        <span class="material-symbols-outlined" style="color:var(--on-surface-variant);">chevron_right</span>
      `;
      row.addEventListener('click', () => openArtistSheet(artist));
      artistsList.appendChild(row);
      if (i < DATA.artists.length - 1) {
        const div = document.createElement('div');
        div.className = 'divider';
        artistsList.appendChild(div);
      }
    });

    const albumsList = $('albums-list');
    albumsList.innerHTML = '';
    DATA.albums.forEach(alb => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'album-row';
      row.innerHTML = `
        <div class="artist-row-left">
          <img src="${esc(alb.cover)}" alt="${esc(alb.title)}" />
          <div class="track-info">
            <div class="track-title">${esc(alb.title)}</div>
            <div class="track-sub">${esc(alb.artist)}</div>
          </div>
        </div>
        <span class="track-duration">${esc(alb.duration)}</span>
      `;
      row.addEventListener('click', () => playTrack(alb.trackId, { context: alb.title, openPlayer: true }));
      albumsList.appendChild(row);
    });
  }

  // Render Explore
  function renderExplore() {
    const chips = $('mood-filter-chips');
    chips.innerHTML = '';
    DATA.moods.forEach(m => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip${activeMood === m.id ? ' is-active' : ''}`;
      b.textContent = m.label;
      b.addEventListener('click', () => {
        activeMood = m.id;
        renderExplore();
      });
      chips.appendChild(b);
    });

    const grid = $('mood-grid');
    grid.innerHTML = '';
    DATA.moods.filter(m => m.id !== 'all').forEach(m => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'mood-card mood-card-dark';
      card.innerHTML = `
        ${m.image ? `<img class="mood-person-img" src="${esc(m.image)}" alt="${esc(m.label)}" />` : ''}
        <div class="mood-dark-scrim" aria-hidden="true"></div>
        <div class="mood-card-copy">
          <h3>${esc(m.label)}</h3>
          <p>${esc(m.desc)}</p>
        </div>
      `;
      card.addEventListener('click', () => {
        activeMood = m.id;
        renderExplore();
        const matches = allTracks().filter(t => (t.moods || []).includes(m.id));
        if (matches[0]) playTrack(matches[0].id, { context: m.label, newQueue: matches.map(t => t.id) });
      });
      grid.appendChild(card);
    });

    const filtered = activeMood === 'all'
      ? allTracks()
      : allTracks().filter(t => (t.moods || []).includes(activeMood));
    const activeMoodObj = DATA.moods.find(m => m.id === activeMood);
    $('explore-list-heading').textContent = activeMoodObj ? activeMoodObj.label : 'All Tracks';
    $('explore-count').textContent = plural(filtered.length, 'track');

    const list = $('explore-tracks-list');
    list.innerHTML = '';
    if (!filtered.length) {
      list.innerHTML = `<div class="empty-state">No tracks match this mood yet.</div>`;
    } else {
      filtered.forEach(t => list.appendChild(buildCompactRow(t, {
        context: activeMoodObj?.label || 'Explore',
        queueIds: filtered.map(x => x.id),
      })));
    }
  }

  // Render AI Chat
  function renderChat() {
    const thread = $('chat-thread');
    thread.innerHTML = '';
    state.chatHistory.forEach(msg => {
      if (msg.role === 'user') {
        const w = document.createElement('div');
        w.className = 'msg-user-wrap';
        w.innerHTML = `<div class="msg-user">${esc(msg.text)}</div>`;
        thread.appendChild(w);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'msg-ai';
        const cardsHtml = (msg.trackIds || []).map(id => {
          const t = findTrack(id);
          const playing = currentTrackId === t.id && isTrackPlaying();
          return `
            <article class="rec-card">
              <div class="rec-card-head">
                <div class="rec-card-left">
                  <img src="${esc(t.cover)}" alt="${esc(t.title)} cover" />
                  <div class="track-info">
                    <div class="track-title" style="font-size:14.5px;">${esc(t.title)}</div>
                    <div class="track-sub" style="font-size:12px;">${esc(t.artist)}</div>
                  </div>
                </div>
                <span class="track-duration">${esc(t.durationLabel || fmtTime(t.duration))}</span>
              </div>
              <div class="rec-card-foot">
                <span class="rec-tag ${t.tagTone === 'secondary' ? 'secondary' : ''}">${esc(t.tag || 'AI Pick')}</span>
                <div class="rec-actions">
                  <button type="button" class="btn-glass btn-sm" data-queue-id="${esc(t.id)}" aria-label="Add to queue">
                    <span class="material-symbols-outlined" style="font-size:16px;">playlist_add</span>
                  </button>
                  <button type="button" class="btn-primary btn-sm" data-play-rec="${esc(t.id)}">
                    <span class="material-symbols-outlined icon-filled" style="font-size:16px;">${playing ? 'pause' : 'play_arrow'}</span>
                    <span>${playing ? 'Playing' : 'Play Now'}</span>
                  </button>
                </div>
              </div>
            </article>
          `;
        }).join('');

        wrap.innerHTML = `
          <div class="msg-ai-head">
            <div class="msg-ai-avatar">
              <span class="material-symbols-outlined icon-filled" aria-hidden="true">auto_awesome</span>
            </div>
            <span class="msg-ai-name">Xico AI</span>
          </div>
          <p class="msg-ai-text">${esc(msg.text)}</p>
          ${cardsHtml}
        `;
        thread.appendChild(wrap);
      }
    });

    thread.querySelectorAll('[data-play-rec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.playRec;
        if (currentTrackId === id && isTrackPlaying()) {
          togglePlayPause();
        } else {
          playTrack(id, { context: 'Xico AI Chat', openPlayer: false });
        }
        renderChat();
      });
    });

    thread.querySelectorAll('[data-queue-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.queueId;
        if (!queue.includes(id)) queue.push(id);
        renderQueuePanel();
        showToast(`Added "${findTrack(id).title}" to queue`);
      });
    });
  }

  function sendChatPrompt(text) {
    const clean = (text || '').trim();
    if (!clean) return;
    state.chatHistory.push({ role: 'user', text: clean });
    saveState();
    renderChat();
    $('ai-status-text').textContent = 'Xico is curating your soundscape...';
    $('shell-scroll').scrollTop = $('shell-scroll').scrollHeight;

    setTimeout(() => {
      const reply = DATA.generateAIReply(clean, allTracks());
      state.chatHistory.push({
        role: 'ai',
        text: reply.text,
        trackIds: reply.tracks.map(t => t.id),
      });
      saveState();
      renderChat();
      $('ai-status-text').textContent = 'Xico is ready for your next mood';
      $('shell-scroll').scrollTop = $('shell-scroll').scrollHeight;
    }, 520);
  }

  // Clean Glass-Panel Compact Row (matching user's Based on Your Listening screenshot)
  function buildCompactRow(track, options = {}) {
    const isActive = track.id === currentTrackId;
    const row = document.createElement('div');
    row.className = `album-row${isActive ? ' is-active' : ''}`;
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.style.cursor = 'pointer';
    row.innerHTML = `
      <div class="artist-row-left" style="flex:1; min-width:0;">
        <img src="${esc(track.cover)}" alt="${esc(track.title)}" />
        <div class="track-info">
          <div class="track-title">${esc(track.title)}</div>
          <div class="track-sub">${esc(track.artist)}${track.album ? ' · ' + esc(track.album) : ''}</div>
        </div>
      </div>
      <div class="track-trailing">
        ${options.allowManage ? `
          <button type="button" class="mini-action-btn" data-edit-id="${esc(track.id)}" aria-label="Edit ${esc(track.title)}">
            <span class="material-symbols-outlined" style="font-size:17px;">edit</span>
          </button>
          <button type="button" class="mini-action-btn" data-del-local="${esc(track.id)}" aria-label="Delete ${esc(track.title)}">
            <span class="material-symbols-outlined" style="font-size:17px;">delete</span>
          </button>
        ` : ''}
        <span class="track-duration">${esc(track.durationLabel || fmtTime(track.duration))}</span>
      </div>
    `;
    row.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-edit-id]');
      if (editBtn) {
        e.stopPropagation();
        openEditLocalTrackSheet(editBtn.dataset.editId);
        return;
      }
      const delBtn = e.target.closest('[data-del-local]');
      if (delBtn) {
        e.stopPropagation();
        deleteLocalTrack(delBtn.dataset.delLocal);
        return;
      }
      playTrack(track.id, {
        context: options.context || 'Library',
        newQueue: options.queueIds,
        openPlayer: Boolean(options.openPlayer),
      });
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        row.click();
      }
    });
    return row;
  }

  // Build a crisp 2x2 mosaic collage HTML from up to 4 track covers
  function buildMosaicHtml(trackIds) {
    const fallback = 'assets/images/songs/aasamalli.jpg';
    const pool = (trackIds || []).map(id => findTrack(id)?.cover).filter(Boolean);
    const seed = allTracks().map(t => t.cover);
    const covers = [];
    for (let i = 0; i < 4; i++) {
      covers.push(pool[i % Math.max(pool.length, 1)] || seed[i % Math.max(seed.length, 1)] || fallback);
    }
    return `<div class="lib-mosaic">${covers.map(src => `<img src="${esc(src)}" alt="" loading="lazy" />`).join('')}</div>`;
  }

  // Smooth tactile ripple + spring pulse on song/card tap
  function triggerSongTapFX(el, ev) {
    if (!el) return;
    el.classList.remove('is-tap-pop');
    void el.offsetWidth;
    el.classList.add('is-tap-pop');
    setTimeout(() => el.classList.remove('is-tap-pop'), 420);

    const rect = el.getBoundingClientRect();
    const x = ev && typeof ev.clientX === 'number' && ev.clientX > 0 ? ev.clientX - rect.left : rect.width / 2;
    const y = ev && typeof ev.clientY === 'number' && ev.clientY > 0 ? ev.clientY - rect.top : rect.height / 2;
    const ripple = document.createElement('span');
    ripple.className = 'xico-tap-ripple';
    const sz = Math.max(rect.width, rect.height) * 1.45;
    ripple.style.width = `${sz}px`;
    ripple.style.height = `${sz}px`;
    ripple.style.left = `${x - sz / 2}px`;
    ripple.style.top = `${y - sz / 2}px`;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.appendChild(ripple);
    setTimeout(() => ripple.remove(), 560);
  }

  // Render Library (Playlists / Made for You / Recently Played + Local Uploads)
  function renderLibrary() {
    const all = allTracks();
    const likedTracks = state.favorites.map(id => all.find(t => t.id === id)).filter(Boolean);
    const plCountEl = $('custom-pl-count');
    if (plCountEl) plCountEl.textContent = plural(state.customPlaylists.length + 1, 'list');

    // 1. Playlists Row ("My Likes" gradient heart card + 2x2 collage playlist cards)
    const plRow = $('lib-playlists-row');
    if (plRow) {
      plRow.innerHTML = '';

      // My Likes Card
      const likesCard = document.createElement('button');
      likesCard.type = 'button';
      likesCard.className = 'lib-square-card';
      likesCard.innerHTML = `
        <div class="lib-art lib-likes-art">
          <span class="lib-likes-brand">XICO</span>
          <div class="lib-likes-heart">
            <span class="lib-likes-label">My<br/>Likes</span>
          </div>
        </div>
        <div class="lib-card-meta-row">
          <span class="lib-dl-dot" aria-hidden="true">
            <span class="material-symbols-outlined">arrow_downward</span>
          </span>
          <span class="lib-card-title">My Likes</span>
        </div>
      `;
      likesCard.addEventListener('click', (ev) => {
        triggerSongTapFX(likesCard, ev);
        navigate('likes');
      });
      plRow.appendChild(likesCard);

      // Custom Playlists (2x2 cover collage)
      state.customPlaylists.forEach(pl => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'lib-square-card';
        const cover = pl.trackIds[0] ? findTrack(pl.trackIds[0]).cover : 'assets/images/songs/aasamalli.jpg';
        card.innerHTML = `
          <div class="lib-art">
            ${buildMosaicHtml(pl.trackIds)}
            <span class="lib-card-del" data-del-pl="${esc(pl.id)}" title="Delete playlist" aria-label="Delete playlist">
              <span class="material-symbols-outlined" style="font-size:15px;">close</span>
            </span>
          </div>
          <div class="lib-card-meta-row">
            <span class="lib-dl-dot" aria-hidden="true">
              <span class="material-symbols-outlined">arrow_downward</span>
            </span>
            <span class="lib-card-title">${esc(pl.name)}</span>
          </div>
        `;
        card.addEventListener('click', (ev) => {
          if (ev.target.closest('[data-del-pl]')) {
            ev.stopPropagation();
            state.customPlaylists = state.customPlaylists.filter(p => p.id !== pl.id);
            saveState();
            renderLibrary();
            showToast(`Deleted "${pl.name}"`);
            return;
          }
          triggerSongTapFX(card, ev);
          openPlaylistSheet({ ...pl, title: pl.name, subtitle: 'Your custom playlist', cover, isCustom: true });
        });
        plRow.appendChild(card);
      });

      // Fallback quick card when user has few custom playlists
      if (localTracks.length) {
        const upCard = document.createElement('button');
        upCard.type = 'button';
        upCard.className = 'lib-square-card';
        upCard.innerHTML = `
          <div class="lib-art">${buildMosaicHtml(localTracks.map(x => x.id))}</div>
          <div class="lib-card-meta-row">
            <span class="lib-dl-dot" aria-hidden="true">
              <span class="material-symbols-outlined">arrow_downward</span>
            </span>
            <span class="lib-card-title">My Uploads</span>
          </div>
        `;
        upCard.addEventListener('click', (ev) => {
          triggerSongTapFX(upCard, ev);
          playTrack(localTracks[0].id, { context: 'My Uploaded Songs', newQueue: localTracks.map(x => x.id), openPlayer: true });
        });
        plRow.appendChild(upCard);
      }
    }

    // 2. Made for You Row (Wide Featured Card + Square Peek Card)
    const mfyRow = $('lib-made-for-you-row');
    if (mfyRow) {
      mfyRow.innerHTML = '';
      const tamilIds = all.filter(t => /tamil|indie|sai/i.test(`${t.genre} ${t.artist} ${t.mood}`)).map(t => t.id);
      const walkerIds = all.filter(t => /alan walker|electronic|night/i.test(`${t.artist} ${t.genre} ${t.mood}`)).map(t => t.id);

      const saiIds = all.filter(t => /sai abhyankkar/i.test(t.artist)).map(t => t.id);

      const mfySlides = [
        {
          cls: 'lib-mfy-slide',
          eyebrow: 'REEL',
          title: '2026 Delivered',
          pill: '',
          context: '2026 Delivered',
          ids: (state.recentIds.length ? state.recentIds : all.map(t => t.id)).filter(Boolean),
          art: `<div class="lib-wide-art lib-delivered-art">
            <div class="lib-delivered-text">2026<br/>Delivered</div>
            <span class="material-symbols-outlined lib-delivered-icon icon-filled" aria-hidden="true">graphic_eq</span>
          </div>`,
        },
        {
          cls: 'lib-mfy-slide',
          eyebrow: 'PLAYLIST',
          title: 'My Top Songs 2026',
          pill: 'ALL-ACCESS',
          context: 'My Top Songs 2026',
          ids: all.map(t => t.id),
          art: `<div class="lib-wide-art">${buildMosaicHtml(tamilIds.length ? tamilIds : all.map(t => t.id))}<div class="lib-art-scrim"><span>My Top Songs 2026</span></div></div>`,
        },
        {
          cls: 'lib-mfy-slide',
          eyebrow: 'PLAYLIST',
          title: 'Sai Abhyankkar Mix',
          pill: 'FEATURED',
          context: 'Sai Abhyankkar Mix',
          ids: saiIds.length ? saiIds : all.map(t => t.id),
          art: `<div class="lib-wide-art">${buildMosaicHtml(saiIds.length ? saiIds : all.map(t => t.id))}<div class="lib-art-scrim"><span>Sai Abhyankkar Mix</span></div></div>`,
        },
        {
          cls: 'lib-mfy-slide',
          eyebrow: 'PLAYLIST',
          title: 'Night Drive Mix',
          pill: 'LOCAL',
          context: 'Night Drive Mix',
          ids: walkerIds.length ? walkerIds : all.map(t => t.id),
          art: `<div class="lib-wide-art">${buildMosaicHtml(walkerIds.length ? walkerIds : all.map(t => t.id))}<div class="lib-art-scrim"><span>Night Drive Mix</span></div></div>`,
        },
      ];

      mfySlides.forEach(s => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = s.cls;
        card.innerHTML = `
          ${s.art}
          <div class="lib-eyebrow">${esc(s.eyebrow)}</div>
          <div class="lib-card-title">${esc(s.title)}</div>
          ${s.pill ? `<span class="lib-access-pill">${esc(s.pill)}</span>` : ''}
        `;
        card.addEventListener('click', (ev) => {
          triggerSongTapFX(card, ev);
          if (s.ids.length) playTrack(s.ids[0], { context: s.context, newQueue: s.ids, openPlayer: true });
        });
        mfyRow.appendChild(card);
      });

      const mfyDots = document.querySelectorAll('#mfy-dots .hero-dot');
      if (mfyDots.length && !mfyRow.dataset.dotsBound) {
        mfyRow.dataset.dotsBound = '1';
        let mfyTimer = null;
        mfyRow.addEventListener('scroll', () => {
          clearTimeout(mfyTimer);
          mfyTimer = setTimeout(() => {
            const idx = Math.max(0, Math.min(mfyDots.length - 1, Math.round(mfyRow.scrollLeft / (mfyRow.clientWidth || 1))));
            mfyDots.forEach((d, i) => d.classList.toggle('is-active', i === idx));
          }, 40);
        }, { passive: true });
        mfyDots.forEach(dot => {
          dot.addEventListener('click', () => {
            const i = Number(dot.dataset.mfySlide || 0);
            mfyRow.scrollTo({ left: i * (mfyRow.clientWidth + 12), behavior: 'smooth' });
          });
        });
      }
    }

    // 3. Recently Played Row (Square Cards with Shuffle/Play Corner Badge + Eyebrow + Tag)
    const recRow = $('lib-recent-row');
    if (recRow) {
      recRow.innerHTML = '';
      const recentTracks = state.recentIds.map(id => all.find(t => t.id === id)).filter(Boolean);
      const source = recentTracks.length ? recentTracks : all.slice(0, 8);
      source.slice(0, 8).forEach((t, idx) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'lib-square-card';
        const isFirst = idx === 0;
        const artInner = isFirst
          ? buildMosaicHtml(source.slice(0, 4).map(x => x.id))
          : `<img class="lib-cover-single" src="${esc(t.cover)}" alt="${esc(t.title)}" loading="lazy" />`;
        const badgeIcon = isFirst ? 'shuffle' : 'play_arrow';
        const badgeLbl = isFirst ? 'PLAYLIST' : 'TRACK';
        card.innerHTML = `
          <div class="lib-art">
            ${artInner}
            <span class="lib-corner-badge" aria-hidden="true">
              <span class="material-symbols-outlined icon-filled">${badgeIcon}</span>
            </span>
          </div>
          <div class="lib-eyebrow">${badgeLbl}</div>
          <div class="lib-card-title-row">
            ${isFirst ? '<span class="lib-dl-dot" aria-hidden="true"><span class="material-symbols-outlined">arrow_downward</span></span>' : ''}
            <span class="lib-card-title">${esc(isFirst ? 'Recently Played Mix' : t.title)}</span>
          </div>
          ${idx === 1 ? '<span class="lib-access-pill">ALL-ACCESS</span>' : ''}
        `;
        card.addEventListener('click', (ev) => {
          triggerSongTapFX(card, ev);
          const q = source.map(x => x.id);
          playTrack(t.id, { context: isFirst ? 'Recently Played Mix' : 'Recently Played', newQueue: q, openPlayer: true });
        });
        recRow.appendChild(card);
      });
    }

    // 4. Local Uploaded Songs (compact rows shown when user uploads local MP3s)
    const localSec = $('local-tracks-section');
    const localList = $('local-tracks-list');
    if (localTracks.length) {
      localSec.hidden = false;
      const totalBytes = localTracks.reduce((acc, t) => acc + (t.fileSize || 0), 0);
      $('local-tracks-count').textContent = plural(localTracks.length, 'song');
      $('local-storage-meta').textContent = totalBytes ? ` · ${fmtSize(totalBytes)} saved` : '';
      localList.innerHTML = '';
      localTracks.forEach((t, idx) => {
        const row = buildCompactRow(t, {
          context: 'My Uploaded Songs',
          queueIds: localTracks.map(x => x.id),
          allowManage: true,
          openPlayer: true,
        });
        row.classList.add('local-track-enter');
        row.style.animationDelay = `${Math.min(idx * 55, 380)}ms`;
        localList.appendChild(row);
      });
    } else {
      localSec.hidden = true;
    }
  }

  // Sheets (Playlists, Artists, Notifications, Create Playlist)
  function openSheet(title, renderFn) {
    $('sheet-title').textContent = title;
    const body = $('sheet-body');
    body.innerHTML = '';
    renderFn(body);
    $('sheet-overlay').hidden = false;
  }

  function closeSheet() {
    $('sheet-overlay').hidden = true;
    window.__refreshUploadModal = null;
  }

  function openPlaylistSheet(pl) {
    openSheet(pl.title, (body) => {
      const top = document.createElement('div');
      top.style.cssText = 'display:flex; align-items:center; gap:12px;';
      top.innerHTML = `
        <img src="${esc(pl.cover)}" alt="${esc(pl.title)}" style="width:62px;height:62px;border-radius:14px;object-fit:cover;flex-shrink:0;" />
        <div class="track-info">
          <div class="track-sub">${esc(pl.subtitle || '')}</div>
          <button type="button" class="btn-primary btn-sm" style="margin-top:8px;" id="sheet-play-all">
            <span class="material-symbols-outlined icon-filled" style="font-size:17px;">play_arrow</span>
            <span>Play All</span>
          </button>
        </div>
      `;
      body.appendChild(top);
      top.querySelector('#sheet-play-all').addEventListener('click', () => {
        if (pl.trackIds.length) {
          playTrack(pl.trackIds[0], { context: pl.title, newQueue: [...pl.trackIds], openPlayer: true });
          closeSheet();
        } else {
          showToast('This playlist has no tracks yet.');
        }
      });

      const list = document.createElement('div');
      list.className = 'track-list';
      if (!pl.trackIds.length) {
        list.innerHTML = `<div class="empty-state">No tracks yet. Play any song and add it!</div>`;
      } else {
        pl.trackIds.forEach(id => {
          const t = findTrack(id);
          list.appendChild(buildTrackRow(t, { context: pl.title, queueIds: [...pl.trackIds], showFav: true, openPlayer: true }));
        });
      }
      body.appendChild(list);

      if (pl.isCustom) {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn-glass btn-sm';
        addBtn.innerHTML = `<span class="material-symbols-outlined">add</span><span>Add Current Track (${esc(findTrack(currentTrackId).title)})</span>`;
        addBtn.addEventListener('click', () => {
          const target = state.customPlaylists.find(p => p.id === pl.id);
          if (target && !target.trackIds.includes(currentTrackId)) {
            target.trackIds.push(currentTrackId);
            saveState();
            renderLibrary();
            openPlaylistSheet({ ...target, title: target.name, subtitle: 'Your custom playlist', cover: pl.cover, isCustom: true });
            showToast('Added to playlist');
          } else {
            showToast('Already in this playlist');
          }
        });
        body.appendChild(addBtn);
      }
    });
  }

  // Dedicated My Likes Full Page Renderer
  function renderLikesPage() {
    const all = allTracks();
    const likedTracks = state.favorites.map(id => all.find(t => t.id === id)).filter(Boolean);
    const countEl = $('likes-page-count');
    const listEl = $('likes-page-list');
    const backBtn = $('likes-back-btn');
    const playAllBtn = $('likes-play-all-btn');
    const shufBtn = $('likes-shuffle-btn');

    if (backBtn) backBtn.onclick = () => navigate('library');
    if (countEl) countEl.textContent = `${plural(likedTracks.length, 'song')} · Saved offline`;

    if (playAllBtn) {
      playAllBtn.onclick = () => {
        if (!likedTracks.length) { showToast('Like a song first!'); return; }
        playTrack(likedTracks[0].id, { context: 'My Likes', newQueue: likedTracks.map(x => x.id), openPlayer: true });
      };
    }
    if (shufBtn) {
      shufBtn.onclick = () => {
        if (!likedTracks.length) { showToast('Like a song first!'); return; }
        const ids = likedTracks.map(x => x.id).sort(() => Math.random() - 0.5);
        playTrack(ids[0], { context: 'My Likes', newQueue: ids, openPlayer: true });
      };
    }

    if (listEl) {
      listEl.innerHTML = '';
      if (!likedTracks.length) {
        listEl.innerHTML = `<div class="empty-state">
          <span class="material-symbols-outlined" style="font-size:36px; opacity:0.65;">favorite</span>
          <span>Tap the heart icon on any song to save it to My Likes.</span>
        </div>`;
      } else {
        likedTracks.forEach(t => {
          listEl.appendChild(buildCompactRow(t, {
            context: 'My Likes',
            queueIds: likedTracks.map(x => x.id),
            openPlayer: true,
          }));
        });
      }
    }
  }

  // Dedicated Dynamic Artist Page (works for every artist in the app!)
  let prevViewBeforeArtist = 'home';
  let currentArtistTrackIds = [];

  function extractPrimaryArtist(artistStr) {
    return String(artistStr || 'Artist').split(/,|&|·|\bfeat\.?\b|\bft\.?\b/i)[0].trim() || 'Artist';
  }

  function getFollowedArtists() {
    try { return JSON.parse(localStorage.getItem('xico_followed_artists') || '[]'); } catch (_) { return []; }
  }

  function toggleFollowArtist(name) {
    const list = getFollowedArtists();
    const idx = list.indexOf(name);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(name);
    try { localStorage.setItem('xico_followed_artists', JSON.stringify(list)); } catch (_) {}
    return idx < 0;
  }

  function openArtistPage(artistOrName) {
    const rawName = typeof artistOrName === 'string' ? artistOrName : (artistOrName?.name || 'Artist');
    const name = extractPrimaryArtist(rawName);
    const known = (DATA.artists || []).find(a => a.name.toLowerCase() === name.toLowerCase());
    const needle = name.toLowerCase();
    const songs = allTracks().filter(t => String(t.artist || '').toLowerCase().includes(needle) || String(t.album || '').toLowerCase().includes(needle));
    const displaySongs = songs.length ? songs : [findTrack(currentTrackId)];
    const photo = known?.avatar || displaySongs[0]?.cover || 'assets/images/songs/aasamalli.jpg';

    if (currentView && currentView !== 'artist') prevViewBeforeArtist = currentView;
    currentArtistTrackIds = displaySongs.map(t => t.id);

    const photoEl = $('artist-page-photo');
    const nameEl = $('artist-page-name');
    const subEl = $('artist-page-sub');
    const metaEl = $('artist-page-meta');
    const bioEl = $('artist-page-bio');
    const countEl = $('artist-songs-count');
    const songsEl = $('artist-page-songs');
    const followBtn = $('artist-follow-btn');
    const followIcon = $('artist-follow-icon');
    const menuEl = $('artist-glass-menu');
    const moreBtn = $('artist-more-btn');
    const playAfterSub = $('agm-playafter-sub');

    if (menuEl) menuEl.hidden = true;
    if (photoEl) { photoEl.src = photo; photoEl.alt = name; }
    if (nameEl) nameEl.textContent = name;
    if (subEl) subEl.textContent = `${plural(displaySongs.length, 'song')} · Verified Artist`;
    if (metaEl) metaEl.textContent = `${known?.genre || displaySongs[0]?.genre || 'Music'} · 2026 · Spatial · Lossless`;
    if (bioEl) bioEl.textContent = known?.bio || `Discover all official songs and spatial mixes from ${name} on Xico.`;
    if (countEl) countEl.textContent = plural(displaySongs.length, 'track');
    if (playAfterSub) playAfterSub.textContent = name;

    const syncFollowUI = (isF) => {
      if (followIcon) followIcon.textContent = isF ? 'check' : 'add';
      if (followBtn) followBtn.classList.toggle('is-followed', isF);
    };
    syncFollowUI(getFollowedArtists().includes(name));
    if (followBtn) {
      followBtn.onclick = () => {
        const nowF = toggleFollowArtist(name);
        syncFollowUI(nowF);
        showToast(nowF ? `Following ${name}` : `Removed ${name}`);
      };
    }

    if (moreBtn && menuEl) {
      moreBtn.onclick = (e) => {
        e.stopPropagation();
        menuEl.hidden = !menuEl.hidden;
      };
      const closeMenu = () => { menuEl.hidden = true; };
      const bindAction = (id, fn) => {
        const b = $(id);
        if (b) b.onclick = (e) => { e.stopPropagation(); fn(); closeMenu(); };
      };
      bindAction('agm-add-btn', () => {
        const nowF = toggleFollowArtist(name);
        syncFollowUI(nowF);
        showToast(nowF ? `Added ${name}` : `Removed ${name}`);
      });
      bindAction('agm-fav-btn', () => {
        const firstId = currentArtistTrackIds[0];
        if (firstId && !state.favorites.includes(firstId)) {
          state.favorites.unshift(firstId);
          saveState();
        }
        showToast(`Favorited ${name}`);
      });
      bindAction('agm-share-btn', () => showToast(`Link copied · ${name}`));
      bindAction('agm-playlist-btn', () => openCreatePlaylistSheet());
      bindAction('agm-playnext-btn', () => {
        queue = [currentTrackId, ...currentArtistTrackIds.filter(id => id !== currentTrackId), ...queue.filter(id => !currentArtistTrackIds.includes(id))];
        showToast(`Queued ${name} next`);
      });
      bindAction('agm-playafter-btn', () => {
        queue = [...queue, ...currentArtistTrackIds.filter(id => !queue.includes(id))];
        showToast(`Added ${name} to queue`);
      });
      bindAction('agm-less-btn', () => showToast(`We'll suggest less from ${name}`));
    }

    if (songsEl) {
      songsEl.innerHTML = '';
      displaySongs.forEach(t => {
        songsEl.appendChild(buildCompactRow(t, {
          context: name,
          queueIds: currentArtistTrackIds,
          openPlayer: true,
        }));
      });
    }

    const backBtn = $('artist-back-btn');
    if (backBtn) backBtn.onclick = () => navigate(prevViewBeforeArtist || 'home');

    const playAllBtn = $('artist-play-all-btn');
    if (playAllBtn) playAllBtn.onclick = () => {
      if (currentArtistTrackIds.length) {
        playTrack(currentArtistTrackIds[0], { context: name, newQueue: currentArtistTrackIds, openPlayer: true });
      }
    };

    const shufBtn = $('artist-shuffle-btn');
    if (shufBtn) shufBtn.onclick = () => {
      if (currentArtistTrackIds.length) {
        const shuf = [...currentArtistTrackIds].sort(() => Math.random() - 0.5);
        playTrack(shuf[0], { context: name, newQueue: shuf, openPlayer: true });
      }
    };

    if (isPlayerOpen) closePlayer();
    navigate('artist');
  }

  function openArtistSheet(artist) {
    openArtistPage(artist);
  }

  // Clickable artist name inside full-screen player
  const _playerSubEl = $('player-sub');
  if (_playerSubEl) {
    _playerSubEl.setAttribute('role', 'button');
    _playerSubEl.setAttribute('tabindex', '0');
    _playerSubEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const tr = findTrack(currentTrackId);
      if (tr) openArtistPage(tr.artist);
    });
  }

  function openNotificationsSheet() {
    state.notificationsRead = true;
    saveState();
    $('notif-dot').hidden = true;
    openSheet('Notifications', (body) => {
      DATA.notifications.forEach(n => {
        const card = document.createElement('div');
        card.className = 'track-row';
        card.style.cursor = 'default';
        card.innerHTML = `
          <div class="setting-icon"><span class="material-symbols-outlined icon-filled">${n.icon}</span></div>
          <div class="track-info">
            <div class="track-title" style="font-size:13.5px;">${esc(n.title)}</div>
            <div class="track-sub" style="white-space:normal;font-size:12px;">${esc(n.text)}</div>
          </div>
          <span class="track-duration">${esc(n.time)}</span>
        `;
        body.appendChild(card);
      });
    });
  }

  function openCreatePlaylistSheet() {
    openSheet('New Playlist', (body) => {
      body.innerHTML = `
        <input type="text" id="new-pl-name" class="inline-input" placeholder="e.g., Late Night Tamil Vibes" maxlength="32" />
        <button type="button" class="btn-primary" id="create-pl-confirm">Create Playlist</button>
      `;
      const input = body.querySelector('#new-pl-name');
      setTimeout(() => input.focus(), 60);
      body.querySelector('#create-pl-confirm').addEventListener('click', () => {
        const name = input.value.trim();
        if (!name) return showToast('Enter a playlist name');
        state.customPlaylists.unshift({
          id: 'pl-' + Date.now(),
          name,
          trackIds: [currentTrackId],
        });
        saveState();
        closeSheet();
        renderLibrary();
        showToast(`Created "${name}"`);
      });
    });
  }

  // Player Logic
  function syncPlayerUI() {
    const t = findTrack(currentTrackId);
    const playing = isTrackPlaying();
    const isFav = state.favorites.includes(t.id);

    const activeTrack = hasActiveTrack();
    const npImg = $('header-np-img');
    const npBtn = $('header-now-playing');
    if (npImg) npImg.src = t.cover;
    if (npBtn) {
      npBtn.classList.toggle('is-playing', playing);
      npBtn.classList.toggle('is-hidden', !activeTrack);
      npBtn.setAttribute('aria-hidden', String(!activeTrack));
    }
    updateMediaSessionAndNotification(t, playing, activeTrack);
    $('mini-cover').src = t.cover;
    $('mini-title').textContent = t.title;
    $('mini-artist').textContent = t.artist;
    $('mini-play-icon').textContent = playing ? 'pause' : 'play_arrow';

    $('player-bg-img').src = t.cover;
    $('player-cover-img').src = t.cover;
    $('player-title').textContent = t.title;
    $('player-sub').textContent = `${t.artist} · ${t.album}`;
    $('player-context-name').textContent = currentContextName;
    $('player-quality').textContent = t.quality || 'Lossless · 24-bit';
    $('play-pause-icon').textContent = playing ? 'pause' : 'play_arrow';
    $('play-pause-btn').setAttribute('aria-label', playing ? 'Pause track' : 'Play track');
    $('album-stage').classList.toggle('is-playing', playing);
    const pSheet = document.querySelector('.player-sheet-fullbleed');
    if (pSheet) pSheet.classList.toggle('is-playing', playing);
    syncVideoCanvas();

    $('player-fav-btn').classList.toggle('is-fav', isFav);
    $('player-fav-icon').classList.toggle('icon-filled', isFav);

    $('shuffle-btn').classList.toggle('is-active', isShuffle);
    $('repeat-btn').classList.toggle('is-active', repeatMode !== 'off');
    $('repeat-icon').textContent = repeatMode === 'one' ? 'repeat_one' : 'repeat';

    renderLyricsPanel();
    renderQueuePanel();
    if (currentView === 'home') renderHome();
    if (currentView === 'explore') renderExplore();
    if (currentView === 'library') renderLibrary();
    if (currentView === 'chat') renderChat();
    updateMiniPlayerVisibility();
  }

  function playTrack(trackId, opts = {}) {
    const t = findTrack(trackId);
    currentTrackId = t.id;
    if (opts.context) currentContextName = opts.context;
    if (Array.isArray(opts.newQueue) && opts.newQueue.length) {
      queue = [...opts.newQueue];
    } else if (!queue.includes(t.id)) {
      queue.unshift(t.id);
    }

    if (t.streamViaYouTube && t.youtubeId) {
      // Stop local MP3 cleanly and stream real audio + live HD video from YouTube
      AUDIO.stop(true);
      isYtAudioActive = true;
      ytIsPlaying = true;
      ytOffsetSec = 0;
      ytStartWall = performance.now();
    } else {
      isYtAudioActive = false;
      ytIsPlaying = false;
      ytOffsetSec = 0;
      AUDIO.setSpatial(state.settings.spatial);
      AUDIO.setVolume(state.settings.volume);
      AUDIO.loadAndPlay(t, 0);
    }

    // Save stats asynchronously & open player immediately for zero-lag tap response!
    state.recentIds = [t.id, ...state.recentIds.filter(id => id !== t.id)].slice(0, 12);
    state.stats.plays = (state.stats.plays || 0) + 1;
    setTimeout(saveState, 0);

    startTicker();
    if (opts.openPlayer) {
      isPlayerOpen = true;
      $('player-overlay').classList.add('is-open');
      $('player-overlay').setAttribute('aria-hidden', 'false');
      syncHeroVideoPlayback();
    }
    syncPlayerUI();
    if (isPlayerOpen) {
      triggerTrackChangeAnim(opts.dir || 'next');
      startVisualizer();
    }
  }

  function triggerTrackChangeAnim(dir = 'next') {
    const cls = dir === 'prev' ? 'is-swap-prev' : 'is-swap-next';
    const els = [$('player-bg-img'), $('player-title'), $('player-sub'), $('album-stage')];
    els.forEach(el => {
      if (!el) return;
      el.classList.remove('is-swap-next', 'is-swap-prev');
      void el.offsetWidth;
      el.classList.add(cls);
    });
    clearTimeout(window.__xicoSwapTimer);
    window.__xicoSwapTimer = setTimeout(() => {
      els.forEach(el => {
        if (el) el.classList.remove('is-swap-next', 'is-swap-prev');
      });
    }, 520);
  }

  function togglePlayPause() {
    const t = findTrack(currentTrackId);
    if (!hasActiveTrack()) {
      playTrack(currentTrackId, { context: currentContextName });
      return;
    }
    if (isYtAudioActive) {
      if (ytIsPlaying) {
        ytOffsetSec = getActiveTime();
        ytIsPlaying = false;
        sendYtCommand('pauseVideo');
      } else {
        ytIsPlaying = true;
        ytStartWall = performance.now();
        sendYtCommand('playVideo');
      }
      syncPlayerUI();
      return;
    }
    const nowPlaying = AUDIO.togglePlayPause();
    if (nowPlaying) {
      startTicker();
      startVisualizer();
    }
    syncPlayerUI();
  }

  function nextTrack(auto = false) {
    if (auto && repeatMode === 'one') {
      if (isYtAudioActive) {
        ytOffsetSec = 0;
        ytStartWall = performance.now();
        sendYtCommand('seekTo', [0, true]);
      } else {
        AUDIO.seek(0);
      }
      return;
    }
    if (!queue.length) return;
    if (isShuffle && queue.length > 1) {
      const others = queue.filter(id => id !== currentTrackId);
      playTrack(others[Math.floor(Math.random() * others.length)], { context: currentContextName, dir: 'next' });
      return;
    }
    const idx = queue.indexOf(currentTrackId);
    const nextIdx = (idx + 1) % queue.length;
    if (auto && repeatMode === 'off' && nextIdx === 0) {
      if (isYtAudioActive) {
        ytIsPlaying = false;
        sendYtCommand('pauseVideo');
      } else {
        AUDIO.stop(false);
      }
      syncPlayerUI();
      return;
    }
    playTrack(queue[nextIdx], { context: currentContextName });
  }

  function prevTrack() {
    if (getActiveTime() > 4) {
      if (isYtAudioActive) {
        ytOffsetSec = 0;
        ytStartWall = performance.now();
        sendYtCommand('seekTo', [0, true]);
      } else {
        AUDIO.seek(0);
      }
      return;
    }
    const idx = queue.indexOf(currentTrackId);
    const prevIdx = (idx - 1 + queue.length) % queue.length;
    playTrack(queue[prevIdx], { context: currentContextName, dir: 'prev' });
  }

  function toggleFavorite(id) {
    const idx = state.favorites.indexOf(id);
    if (idx >= 0) {
      state.favorites.splice(idx, 1);
      showToast('Removed from Liked Songs');
    } else {
      state.favorites.unshift(id);
      showToast('Saved to Liked Songs');
    }
    saveState();
    syncPlayerUI();
    updateGreetingAndProfile();
  }

  // Exact container-relative 16:9 cover sizing for full-bleed YouTube video canvas
  function sizeYtIframe() {
    const iframe = $('player-yt-iframe');
    const sheet = document.querySelector('.player-sheet-fullbleed');
    if (!iframe || !sheet) return;
    const sw = sheet.clientWidth || window.innerWidth;
    const sh = sheet.clientHeight || window.innerHeight;
    const videoAspect = 16 / 9;
    if (sw / sh > videoAspect) {
      iframe.style.width = `${sw}px`;
      iframe.style.height = `${Math.ceil(sw / videoAspect)}px`;
    } else {
      iframe.style.height = `${sh}px`;
      iframe.style.width = `${Math.ceil(sh * videoAspect)}px`;
    }
  }
  window.addEventListener('resize', sizeYtIframe);

  // Synced Official Music Video Canvas (YouTube muted loop for local MP3s; full audio+video for YT-streamed songs)
  function sendYtCommand(func, args = []) {
    const iframe = $('player-yt-iframe');
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(JSON.stringify({
        event: 'command',
        func,
        args,
      }), '*');
    } catch (_) {}
  }

  window.addEventListener('message', (ev) => {
    if (!String(ev.origin || '').includes('youtube.com')) return;
    let payload = null;
    try {
      payload = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
    } catch (_) {
      return;
    }
    if (!payload) return;
    const stage = $('player-yt-stage');

    if (payload.event === 'onError' || payload.info?.errorCode) {
      const code = payload.info?.errorCode || payload.info;
      ytErrorForId = activeYtId;
      if (stage) stage.classList.remove('is-live');
      if (isYtAudioActive) {
        showToast('Video unavailable on embed — try another song');
        ytIsPlaying = false;
        syncPlayerUI();
      }
      return;
    }

    if (payload.event === 'infoDelivery' && payload.info && typeof payload.info.playerState === 'number') {
      const st = payload.info.playerState;
      if (st === 1) {
        if (stage && isPlayerOpen && videoCanvasEnabled) stage.classList.add('is-live');
        if (isYtAudioActive && !ytIsPlaying) {
          ytIsPlaying = true;
          ytStartWall = performance.now();
          syncPlayerUI();
        }
      } else if (st === 0 && isYtAudioActive) {
        nextTrack(true);
      }
    }
  });

  function syncVideoCanvas(forceReload = false) {
    const stage = $('player-yt-stage');
    const iframe = $('player-yt-iframe');
    const toggleBtn = $('player-video-toggle');
    const toggleIcon = $('player-video-icon');
    if (!stage || !iframe) return;

    if (toggleBtn) toggleBtn.classList.toggle('is-active', videoCanvasEnabled);
    if (toggleIcon) toggleIcon.textContent = videoCanvasEnabled ? 'videocam' : 'videocam_off';

    const t = findTrack(currentTrackId);
    const ytId = t?.youtubeId || '';
    const needAudio = Boolean(t?.streamViaYouTube && isYtAudioActive);
    const wantCanvas = isPlayerOpen && videoCanvasEnabled;
    const shouldLoad = Boolean(ytId) && navigator.onLine && ytErrorForId !== ytId && (needAudio || wantCanvas);

    if (!shouldLoad) {
      stage.classList.remove('is-live');
      stage.hidden = true;
      if (activeYtId && !needAudio) {
        iframe.src = 'about:blank';
        activeYtId = '';
      }
      return;
    }

    sizeYtIframe();
    stage.hidden = !wantCanvas;
    if (forceReload || activeYtId !== ytId) {
      activeYtId = ytId;
      stage.classList.remove('is-live');
      const startSec = needAudio ? Math.max(0, Math.floor(getActiveTime())) : Math.max(0, Math.floor(AUDIO.currentTrack ? AUDIO.getCurrentTime() : 0));
      const originParam = location.protocol.startsWith('http') ? `&origin=${encodeURIComponent(location.origin)}` : '';
      const muteVal = needAudio ? '0' : '1';
      const src = `https://www.youtube.com/embed/${encodeURIComponent(ytId)}?autoplay=1&mute=${muteVal}&controls=0&loop=1&playlist=${encodeURIComponent(ytId)}&playsinline=1&enablejsapi=1&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&fs=0&start=${startSec}${originParam}`;
      iframe.onload = () => {
        const kickPlay = () => {
          try {
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*');
          } catch (_) {}
          if (wantCanvas) stage.classList.add('is-live');
          if (isTrackPlaying()) {
            sendYtCommand('playVideo');
            if (needAudio) {
              sendYtCommand('unMute');
              sendYtCommand('setVolume', [Math.round(state.settings.volume * 100)]);
            } else {
              sendYtCommand('mute');
            }
          } else {
            sendYtCommand('pauseVideo');
          }
        };
        setTimeout(kickPlay, 220);
        setTimeout(kickPlay, 750);
      };
      iframe.src = src;
    } else {
      if (wantCanvas) stage.classList.add('is-live');
      sendYtCommand(isTrackPlaying() ? 'playVideo' : 'pauseVideo');
      if (needAudio) {
        sendYtCommand('unMute');
        sendYtCommand('setVolume', [Math.round(state.settings.volume * 100)]);
      } else {
        sendYtCommand('mute');
      }
    }
  }

  function openPlayer() {
    const overlay = $('player-overlay');
    const sheet = overlay ? overlay.querySelector('.player-sheet') : null;
    const mini = $('mini-player');
    isPlayerOpen = true;
    overlay.classList.add('is-open');
    overlay.setAttribute('aria-hidden', 'false');

    // Smooth GPU FLIP morph expansion straight out of the Mini Player bar
    if (sheet && mini && !mini.hidden) {
      const mRect = mini.getBoundingClientRect();
      const sRect = sheet.getBoundingClientRect();
      if (mRect.height > 10 && sRect.height > 100) {
        const dx = (mRect.left + mRect.width / 2) - (sRect.left + sRect.width / 2);
        const dy = (mRect.top + mRect.height / 2) - (sRect.top + sRect.height / 2);
        const sx = Math.max(0.75, Math.min(1, mRect.width / sRect.width));
        const sy = Math.max(0.08, Math.min(1, mRect.height / sRect.height));
        sheet.style.transition = 'none';
        sheet.style.transformOrigin = '50% 50%';
        sheet.style.borderRadius = '24px';
        sheet.style.opacity = '0.88';
        sheet.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
        void sheet.offsetWidth;
        requestAnimationFrame(() => {
          sheet.style.transition = 'transform 460ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 460ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease';
          sheet.style.transform = 'translate3d(0, 0, 0) scale(1, 1)';
          sheet.style.borderRadius = '';
          sheet.style.opacity = '1';
        });
        setTimeout(() => {
          if (isPlayerOpen) {
            sheet.style.transition = '';
            sheet.style.transform = '';
            sheet.style.opacity = '';
          }
        }, 490);
      }
    }

    syncHeroVideoPlayback();
    if (!hasActiveTrack()) {
      syncPlayerUI();
    } else {
      syncVideoCanvas();
    }
    startVisualizer();
  }

  function closePlayer() {
    const overlay = $('player-overlay');
    const sheet = overlay ? overlay.querySelector('.player-sheet') : null;
    const mini = $('mini-player');
    isPlayerOpen = false;
    if (vizFrame) {
      cancelAnimationFrame(vizFrame);
      vizFrame = null;
    }

    if (sheet && mini && !mini.hidden) {
      const mRect = mini.getBoundingClientRect();
      const sRect = sheet.getBoundingClientRect();
      if (mRect.height > 10 && sRect.height > 100) {
        const dx = (mRect.left + mRect.width / 2) - (sRect.left + sRect.width / 2);
        const dy = (mRect.top + mRect.height / 2) - (sRect.top + sRect.height / 2);
        const sx = Math.max(0.75, Math.min(1, mRect.width / sRect.width));
        const sy = Math.max(0.08, Math.min(1, mRect.height / sRect.height));
        sheet.style.transition = 'transform 380ms cubic-bezier(0.32, 0.72, 0, 1), border-radius 380ms cubic-bezier(0.32, 0.72, 0, 1), opacity 300ms ease';
        sheet.style.borderRadius = '24px';
        sheet.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
        sheet.style.opacity = '0';
        setTimeout(() => {
          overlay.classList.remove('is-open');
          overlay.setAttribute('aria-hidden', 'true');
          sheet.style.transition = '';
          sheet.style.transform = '';
          sheet.style.borderRadius = '';
          sheet.style.opacity = '';
        }, 380);
        syncVideoCanvas();
        syncHeroVideoPlayback();
        return;
      }
    }

    overlay.classList.remove('is-open');
    overlay.setAttribute('aria-hidden', 'true');
    syncVideoCanvas();
    syncHeroVideoPlayback();
  }

  // Lyrics & Queue Panels
  function renderLyricsPanel() {
    const t = findTrack(currentTrackId);
    const lines = t.lyrics || ['[Enjoy the soundscape]'];
    const panel = $('lyrics-panel');
    panel.innerHTML = lines.map((l, i) => `<p class="lyric-line" data-lyric-idx="${i}">${esc(l)}</p>`).join('');
  }

  function updateActiveLyric(cur, dur) {
    const panel = $('lyrics-panel');
    if (panel.hidden) return;
    const els = panel.querySelectorAll('.lyric-line');
    if (!els.length) return;
    const progress = Math.min(0.999, cur / Math.max(1, dur));
    const idx = Math.floor(progress * els.length);
    els.forEach((el, i) => el.classList.toggle('is-current', i === idx));
  }

  function renderQueuePanel() {
    const panel = $('queue-panel');
    panel.innerHTML = '';
    const idx = Math.max(0, queue.indexOf(currentTrackId));
    const upcoming = [...queue.slice(idx + 1), ...queue.slice(0, idx)];
    if (!upcoming.length) {
      panel.innerHTML = `<div class="track-sub">Queue is empty</div>`;
      return;
    }
    upcoming.slice(0, 6).forEach(id => {
      const t = findTrack(id);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;padding:4px 0;';
      row.innerHTML = `
        <div class="artist-row-left">
          <img src="${esc(t.cover)}" alt="${esc(t.title)}" style="width:36px;height:36px;border-radius:8px;object-fit:cover;" />
          <div class="track-info">
            <div class="track-title" style="font-size:13px;">${esc(t.title)}</div>
            <div class="track-sub" style="font-size:11.5px;">Up Next · ${esc(t.artist)}</div>
          </div>
        </div>
        <span class="track-duration">${esc(t.durationLabel || fmtTime(t.duration))}</span>
      `;
      row.addEventListener('click', () => playTrack(id, { context: currentContextName }));
      panel.appendChild(row);
    });
  }

  // Time Ticker
  let lastStatSave = 0;
  function startTicker() {
    if (uiTicker) clearInterval(uiTicker);
    uiTicker = setInterval(() => {
      if (!hasActiveTrack()) return;
      const cur = getActiveTime();
      const dur = getActiveDuration();
      if ((isYtAudioActive || AUDIO.mode === 'synth') && cur >= dur) {
        nextTrack(true);
        return;
      }
      const pct = Math.min(100, (cur / Math.max(1, dur)) * 100);
      $('mini-progress-fill').style.width = `${pct}%`;
      $('seek-slider').max = Math.max(1, Math.floor(dur));
      $('seek-slider').value = Math.floor(cur);
      $('seek-slider').style.background =
        `linear-gradient(90deg, var(--primary-container) 0%, var(--secondary) ${pct}%, rgba(255,255,255,0.22) ${pct}%)`;
      $('time-current').textContent = fmtTime(cur);
      $('time-total').textContent = fmtTime(dur);
      updateActiveLyric(cur, dur);

      if (isTrackPlaying()) {
        state.stats.secondsListened = (state.stats.secondsListened || 0) + 0.25;
        if (Date.now() - lastStatSave > 5000) {
          saveState();
          lastStatSave = Date.now();
        }
      }
    }, 250);
  }

  // Real-time Violet-Blue Audio Waveform Visualizer (matching user's bottom card layout)
  function startVisualizer() {
    if (vizFrame) cancelAnimationFrame(vizFrame);
    const canvas = $('waveform-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const bars = 52;
    const smoothHeights = new Float32Array(bars);

    const resizeHiDPI = () => {
      const dpr = Math.min(window.devicePixelRatio || 2, 3);
      const rect = canvas.getBoundingClientRect();
      const cw = Math.max(300, Math.round(rect.width || 380));
      const ch = Math.max(48, Math.round(rect.height || 52));
      const tw = Math.round(cw * dpr);
      const th = Math.round(ch * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
      return { w: cw, h: ch, dpr };
    };

    const draw = (t) => {
      const { w, h, dpr } = resizeHiDPI();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const playing = isTrackPlaying();
      const freq = playing && !isYtAudioActive ? AUDIO.getFrequencyData() : null;
      const dur = getActiveDuration() || 1;
      const pos = getActiveTime() || 0;
      const progress = Math.max(0, Math.min(1, pos / dur));

      const gap = 3;
      const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
      const maxBarH = h - 8;

      for (let i = 0; i < bars; i++) {
        const u = i / (bars - 1);
        // Smooth symmetric studio bell envelope
        const env = 0.34 + 0.66 * Math.sin(u * Math.PI);
        let target = 0.14;

        if (playing) {
          const bin = freq ? freq[Math.min(freq.length - 1, Math.floor(u * 46))] / 255 : 0;
          const w1 = Math.abs(Math.sin(t * 0.0046 + i * 0.31));
          const w2 = Math.abs(Math.sin(t * 0.0029 - i * 0.19));
          const synthWave = (w1 * 0.56 + w2 * 0.44) * env;
          target = freq
            ? Math.max(0.14, Math.min(1, bin * 0.92 + synthWave * 0.36))
            : Math.max(0.16, Math.min(1, 0.18 + synthWave * 0.82));
        } else {
          // Crisp static sculpted resting waveform
          const sculpt = Math.abs(Math.sin(i * 0.42)) * 0.42 + Math.abs(Math.cos(i * 0.19)) * 0.24;
          target = Math.max(0.10, (0.14 + sculpt) * env * 0.62);
        }

        // Smooth interpolation for silky 90/120fps fluid motion
        smoothHeights[i] += (target - smoothHeights[i]) * (playing ? 0.26 : 0.18);
        const bh = Math.max(4, smoothHeights[i] * maxBarH);
        const x = i * (barW + gap);
        const y = (h - bh) / 2;

        const isPlayed = u <= progress;
        const grad = ctx.createLinearGradient(0, y, 0, y + bh);
        if (isPlayed) {
          grad.addColorStop(0, '#FFFFFF');
          grad.addColorStop(0.5, '#F4F4F5');
          grad.addColorStop(1, 'rgba(255, 255, 255, 0.62)');
        } else {
          grad.addColorStop(0, 'rgba(255, 255, 255, 0.56)');
          grad.addColorStop(0.5, 'rgba(212, 212, 216, 0.36)');
          grad.addColorStop(1, 'rgba(161, 161, 170, 0.20)');
        }

        ctx.fillStyle = grad;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, y, barW, bh, 999);
        } else {
          ctx.rect(x, y, barW, bh);
        }
        ctx.fill();
      }

      if (isPlayerOpen && isTrackPlaying()) {
        vizFrame = requestAnimationFrame(draw);
      } else {
        vizFrame = null;
      }
    };
    vizFrame = requestAnimationFrame(draw);
  }

  // Search
  function handleSearch(query) {
    const q = query.trim().toLowerCase();
    const box = $('search-results');
    if (!q) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const hits = allTracks().filter(t =>
      t.title.toLowerCase().includes(q) ||
      t.artist.toLowerCase().includes(q) ||
      t.album.toLowerCase().includes(q) ||
      (t.moods || []).some(m => m.includes(q))
    );
    box.hidden = false;
    box.innerHTML = '';
    if (!hits.length) {
      box.innerHTML = `<div class="empty-state" style="padding:12px;">
        <span>No exact match. Try asking Xico AI!</span>
        <button type="button" class="btn-primary btn-sm" id="search-ask-ai">Ask AI for "${esc(query.trim())}"</button>
      </div>`;
      box.querySelector('#search-ask-ai').addEventListener('click', () => {
        navigate('chat');
        sendChatPrompt(query.trim());
      });
    } else {
      hits.slice(0, 5).forEach(t => box.appendChild(buildTrackRow(t, { context: 'Search Results', openPlayer: false })));
    }
  }

  // Voice Input (Web Speech API)
  function startVoiceInput(targetInput, btnEl, autoSend = false) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice input is not supported in this browser.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    btnEl.classList.add('listening');
    showToast('Listening... speak your song or mood');
    rec.onresult = (ev) => {
      const text = ev.results?.[0]?.[0]?.transcript || '';
      targetInput.value = text;
      if (autoSend && text) {
        sendChatPrompt(text);
        targetInput.value = '';
      } else {
        handleSearch(text);
      }
    };
    rec.onerror = () => showToast('Could not capture voice. Please type.');
    rec.onend = () => btnEl.classList.remove('listening');
    rec.start();
  }

  // Bind All Events
  document.querySelectorAll('[data-nav]').forEach(el => {
    el.addEventListener('click', () => navigate(el.dataset.nav));
  });

  const _npBtnEl = $('header-now-playing');
  if (_npBtnEl) _npBtnEl.addEventListener('click', openPlayer);
  $('mini-player-open').addEventListener('click', openPlayer);
  $('mini-play-btn').addEventListener('click', togglePlayPause);
  $('mini-prev-btn').addEventListener('click', prevTrack);
  $('mini-next-btn').addEventListener('click', () => nextTrack(false));

  $('close-player-btn').addEventListener('click', closePlayer);
  $('play-pause-btn').addEventListener('click', togglePlayPause);
  $('prev-btn').addEventListener('click', prevTrack);
  $('next-btn').addEventListener('click', () => nextTrack(false));
  $('player-fav-btn').addEventListener('click', () => toggleFavorite(currentTrackId));

  $('shuffle-btn').addEventListener('click', () => {
    isShuffle = !isShuffle;
    showToast(isShuffle ? 'Shuffle On' : 'Shuffle Off');
    syncPlayerUI();
  });

  $('repeat-btn').addEventListener('click', () => {
    repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
    const label = repeatMode === 'off' ? 'Repeat Off' : repeatMode === 'all' ? 'Repeat All' : 'Repeat One';
    showToast(label);
    syncPlayerUI();
  });

  $('seek-slider').addEventListener('input', (e) => {
    const targetSec = Number(e.target.value);
    if (isYtAudioActive) {
      ytOffsetSec = targetSec;
      ytStartWall = performance.now();
    } else {
      AUDIO.seek(targetSec);
    }
    $('time-current').textContent = fmtTime(targetSec);
    if (activeYtId) {
      sendYtCommand('seekTo', [targetSec, true]);
    }
  });

  $('player-video-toggle').addEventListener('click', () => {
    videoCanvasEnabled = !videoCanvasEnabled;
    showToast(videoCanvasEnabled ? 'Video Canvas ON' : 'Poster Mode ON');
    syncVideoCanvas(videoCanvasEnabled);
  });

  $('toggle-lyrics-btn').addEventListener('click', () => {
    const show = $('lyrics-panel').hidden;
    $('lyrics-panel').hidden = !show;
    $('queue-panel').hidden = true;
    $('toggle-lyrics-btn').classList.toggle('is-active', show);
    $('toggle-queue-btn').classList.remove('is-active');
  });

  $('toggle-queue-btn').addEventListener('click', () => {
    const show = $('queue-panel').hidden;
    $('queue-panel').hidden = !show;
    $('lyrics-panel').hidden = true;
    $('toggle-queue-btn').classList.toggle('is-active', show);
    $('toggle-lyrics-btn').classList.remove('is-active');
    if (show) renderQueuePanel();
  });

  $('player-ask-ai-btn').addEventListener('click', () => {
    const t = findTrack(currentTrackId);
    closePlayer();
    navigate('chat');
    sendChatPrompt(`Tell me about ${t.title} by ${t.artist} and suggest similar songs`);
  });

  $('play-hero-mix').addEventListener('click', () => {
    playTrack(DATA.tracks[0].id, {
      context: 'Midnight Frequencies',
      newQueue: DATA.tracks.map(t => t.id),
      openPlayer: true,
    });
  });

  $('refine-with-ai').addEventListener('click', () => {
    navigate('chat');
    $('chat-input').value = 'Play calm Tamil indie songs like Mudhal Nee Mudivum Nee';
    $('chat-input').focus();
  });

  $('dashboard-search').addEventListener('input', (e) => handleSearch(e.target.value));
  $('dashboard-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    handleSearch($('dashboard-search').value);
  });
  $('search-mic-btn').addEventListener('click', () => startVoiceInput($('dashboard-search'), $('search-mic-btn'), false));

  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = $('chat-input').value;
    $('chat-input').value = '';
    sendChatPrompt(val);
  });
  $('chat-voice-btn').addEventListener('click', () => startVoiceInput($('chat-input'), $('chat-voice-btn'), true));

  document.querySelectorAll('.prompt-chip').forEach(btn => {
    btn.addEventListener('click', () => sendChatPrompt(btn.dataset.prompt));
  });

  $('notif-btn').addEventListener('click', openNotificationsSheet);
  $('sheet-close-btn').addEventListener('click', closeSheet);
  $('sheet-overlay').addEventListener('click', (e) => {
    if (e.target === $('sheet-overlay')) closeSheet();
  });

  $('recent-see-all').addEventListener('click', () => navigate('explore'));
  $('playlists-see-all').addEventListener('click', () => navigate('explore'));
  $('new-playlist-btn').addEventListener('click', openCreatePlaylistSheet);

  // Upload Local Songs Modal + Persistence
  function openUploadSheet(initialFiles = []) {
    pendingUploadFiles = initialFiles.filter(isAudioFile);
    pendingCoverDataUrl = '';
    editingTrackId = null;

    openSheet('Upload Local Songs', (body) => {
      const renderUploadForm = () => {
        const single = pendingUploadFiles.length === 1;
        const guessed = single ? parseFileName(pendingUploadFiles[0].name) : { title: '', artist: '' };
        const plOptions = state.customPlaylists
          .map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`)
          .join('');

        body.innerHTML = `
          <div class="upload-dropzone" id="modal-dropzone" role="button" tabindex="0">
            <span class="material-symbols-outlined icon-filled" style="font-size:34px; color:var(--primary);">cloud_upload</span>
            <div class="track-title" style="font-size:14.5px;">${pendingUploadFiles.length ? plural(pendingUploadFiles.length, 'audio file') + ' selected' : 'Tap to pick MP3 / WAV / M4A files'}</div>
            <div class="track-sub" style="font-size:12px;">Saved offline in this browser / phone</div>
            <div style="display:flex; gap:8px; margin-top:6px;">
              <button type="button" class="btn-primary btn-sm" id="modal-pick-files">Pick Songs</button>
              <button type="button" class="btn-glass btn-sm" id="modal-pick-folder">Pick Folder</button>
            </div>
          </div>
          ${pendingUploadFiles.length ? `
            <div class="upload-file-list">
              ${pendingUploadFiles.slice(0, 8).map((f, idx) => `
                <div class="upload-file-chip">
                  <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(f.name)}</span>
                  <span style="color:var(--on-surface-variant); flex-shrink:0;">${fmtSize(f.size)}</span>
                </div>
              `).join('')}
              ${pendingUploadFiles.length > 8 ? `<div class="track-sub" style="text-align:center;">+ ${pendingUploadFiles.length - 8} more files</div>` : ''}
            </div>
          ` : ''}
          ${single ? `
            <div class="upload-preview-row">
              <img id="upload-cover-img" class="upload-cover-preview" src="${esc(pendingCoverDataUrl || 'assets/images/app-icon-512.png')}" alt="Cover preview" />
              <div style="flex:1; display:flex; flex-direction:column; gap:6px;">
                <span class="upload-label">Album Cover (Optional)</span>
                <button type="button" class="btn-glass btn-sm" id="pick-cover-btn" style="align-self:flex-start;">
                  <span class="material-symbols-outlined" style="font-size:16px;">image</span>
                  <span>Choose Cover</span>
                </button>
              </div>
            </div>
            <div class="upload-form-group">
              <label class="upload-label" for="upload-title-input">Song Title</label>
              <input id="upload-title-input" class="inline-input" type="text" value="${esc(guessed.title)}" placeholder="Enter song name" />
            </div>
            <div class="upload-form-group">
              <label class="upload-label" for="upload-artist-input">Artist Name</label>
              <input id="upload-artist-input" class="inline-input" type="text" value="${esc(guessed.artist)}" placeholder="Enter artist name" />
            </div>
            <div class="upload-form-group">
              <label class="upload-label" for="upload-album-input">Album / Folder Label</label>
              <input id="upload-album-input" class="inline-input" type="text" value="My Uploads" placeholder="Album name" />
            </div>
          ` : ''}
          <div class="upload-form-group">
            <label class="upload-label" for="upload-playlist-select">Also add to playlist (Optional)</label>
            <select id="upload-playlist-select" class="upload-select">
              <option value="">None — keep in My Uploaded Songs</option>
              ${plOptions}
            </select>
          </div>
          <label style="display:flex; align-items:center; gap:8px; font-size:13px; color:var(--on-surface-variant); cursor:pointer;">
            <input type="checkbox" id="upload-autoplay-check" checked style="accent-color:#ffffff;" />
            <span>Play immediately after uploading</span>
          </label>
          <button type="button" class="btn-primary" id="confirm-upload-btn" ${pendingUploadFiles.length ? '' : 'disabled style="opacity:0.5;cursor:not-allowed;"'}>
            <span class="material-symbols-outlined icon-filled" style="font-size:19px;">upload</span>
            <span>${pendingUploadFiles.length ? `Save & Upload (${pendingUploadFiles.length})` : 'Select Songs First'}</span>
          </button>
        `;

        const dz = body.querySelector('#modal-dropzone');
        dz.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          $('local-audio-input').click();
        });
        dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-dragover'); });
        dz.addEventListener('dragleave', () => dz.classList.remove('is-dragover'));
        dz.addEventListener('drop', (e) => {
          e.preventDefault();
          dz.classList.remove('is-dragover');
          const dropped = Array.from(e.dataTransfer?.files || []).filter(isAudioFile);
          if (dropped.length) {
            pendingUploadFiles = dropped;
            renderUploadForm();
          } else {
            showToast('Please drop audio files (MP3, WAV, M4A, OGG)');
          }
        });

        body.querySelector('#modal-pick-files').addEventListener('click', () => $('local-audio-input').click());
        body.querySelector('#modal-pick-folder').addEventListener('click', () => $('local-folder-input').click());

        const coverBtn = body.querySelector('#pick-cover-btn');
        if (coverBtn) coverBtn.addEventListener('click', () => $('local-cover-input').click());

        const saveBtn = body.querySelector('#confirm-upload-btn');
        saveBtn.addEventListener('click', async () => {
          if (!pendingUploadFiles.length) return;
          const filesToSave = [...pendingUploadFiles];
          const playlistId = body.querySelector('#upload-playlist-select').value;
          const autoplay = body.querySelector('#upload-autoplay-check').checked;
          const customTitle = single ? body.querySelector('#upload-title-input').value.trim() : '';
          const customArtist = single ? body.querySelector('#upload-artist-input').value.trim() : '';
          const customAlbum = single ? body.querySelector('#upload-album-input').value.trim() : '';

          // Switch modal into animated spinning-vinyl progress state
          body.innerHTML = `
            <div class="upload-progress-box">
              <div class="upload-vinyl-spinner">
                <div class="upload-vinyl-spinner-inner">
                  <span class="material-symbols-outlined icon-filled" style="font-size:24px;">music_note</span>
                </div>
              </div>
              <div class="upload-studio-title" id="upload-prog-title">Saving your songs...</div>
              <div class="track-sub" id="upload-prog-sub">0 / ${filesToSave.length}</div>
              <div class="upload-progress-track">
                <div class="upload-progress-fill" id="upload-prog-fill"></div>
              </div>
            </div>
          `;

          const addedIds = [];
          for (let i = 0; i < filesToSave.length; i++) {
            const file = filesToSave[i];
            const parsed = parseFileName(file.name);
            const id = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);
            const tempUrl = URL.createObjectURL(file);
            const duration = await readAudioDuration(tempUrl);
            URL.revokeObjectURL(tempUrl);

            const rec = {
              id,
              title: (single && customTitle) ? customTitle : parsed.title,
              artist: (single && customArtist) ? customArtist : parsed.artist,
              album: (single && customAlbum) ? customAlbum : 'My Uploads',
              duration,
              coverDataUrl: single ? pendingCoverDataUrl : '',
              blob: file,
              fileSize: file.size,
              addedAt: Date.now(),
            };

            if (LOCAL_DB) {
              try {
                await LOCAL_DB.saveTrack(rec);
              } catch (_) {
                showToast('Storage full — playing for this session only');
              }
            }
            const trackObj = recordToTrack(rec);
            localTracks.unshift(trackObj);
            addedIds.push(id);

            const pct = Math.round(((i + 1) / filesToSave.length) * 100);
            const fill = body.querySelector('#upload-prog-fill');
            const sub = body.querySelector('#upload-prog-sub');
            if (fill) fill.style.width = `${pct}%`;
            if (sub) sub.textContent = `${i + 1} / ${filesToSave.length} · ${rec.title}`;
          }

          if (playlistId) {
            const targetPl = state.customPlaylists.find(p => p.id === playlistId);
            if (targetPl) {
              addedIds.forEach(id => {
                if (!targetPl.trackIds.includes(id)) targetPl.trackIds.push(id);
              });
              saveState();
            }
          }

          // Animated success celebration pop
          body.innerHTML = `
            <div class="upload-progress-box">
              <div class="upload-success-badge">
                <span class="material-symbols-outlined icon-filled" style="font-size:34px;">check</span>
              </div>
              <div class="upload-studio-title">Uploaded to Library!</div>
              <div class="track-sub">${plural(addedIds.length, 'song')} saved offline on your device</div>
            </div>
          `;

          pendingUploadFiles = [];
          pendingCoverDataUrl = '';
          renderLibrary();
          if (currentView === 'explore') renderExplore();
          showToast(`Uploaded ${plural(addedIds.length, 'song')}!`);

          setTimeout(() => {
            closeSheet();
            if (autoplay && addedIds[0]) {
              playTrack(addedIds[0], {
                context: 'My Uploaded Songs',
                newQueue: localTracks.map(t => t.id),
                openPlayer: true,
              });
            } else {
              navigate('library');
            }
          }, 760);
        });
      };

      // Expose refresh hook so file/cover inputs update this live modal
      window.__refreshUploadModal = renderUploadForm;
      renderUploadForm();
    });
  }

  function openEditLocalTrackSheet(id) {
    const track = localTracks.find(t => t.id === id);
    if (!track) return;
    editingTrackId = id;
    pendingCoverDataUrl = track.cover.startsWith('data:') ? track.cover : '';

    openSheet('Edit Song Details', (body) => {
      body.innerHTML = `
        <div class="upload-preview-row">
          <img id="upload-cover-img" class="upload-cover-preview" src="${esc(track.cover)}" alt="Cover preview" />
          <div style="flex:1; display:flex; flex-direction:column; gap:6px;">
            <span class="upload-label">Album Cover</span>
            <button type="button" class="btn-glass btn-sm" id="edit-cover-btn" style="align-self:flex-start;">
              <span class="material-symbols-outlined" style="font-size:16px;">image</span>
              <span>Change Cover</span>
            </button>
          </div>
        </div>
        <div class="upload-form-group">
          <label class="upload-label" for="edit-title-input">Song Title</label>
          <input id="edit-title-input" class="inline-input" type="text" value="${esc(track.title)}" />
        </div>
        <div class="upload-form-group">
          <label class="upload-label" for="edit-artist-input">Artist Name</label>
          <input id="edit-artist-input" class="inline-input" type="text" value="${esc(track.artist)}" />
        </div>
        <div class="upload-form-group">
          <label class="upload-label" for="edit-album-input">Album</label>
          <input id="edit-album-input" class="inline-input" type="text" value="${esc(track.album)}" />
        </div>
        <button type="button" class="btn-primary" id="save-edit-local-btn">Save Changes</button>
      `;

      body.querySelector('#edit-cover-btn').addEventListener('click', () => $('local-cover-input').click());
      body.querySelector('#save-edit-local-btn').addEventListener('click', async () => {
        const title = body.querySelector('#edit-title-input').value.trim() || track.title;
        const artist = body.querySelector('#edit-artist-input').value.trim() || track.artist;
        const album = body.querySelector('#edit-album-input').value.trim() || track.album;
        track.title = title;
        track.artist = artist;
        track.album = album;
        if (pendingCoverDataUrl) track.cover = pendingCoverDataUrl;
        track.lyrics = [`Playing "${title}" from your device`, artist];

        if (LOCAL_DB) {
          await LOCAL_DB.updateTrackMeta(id, {
            title, artist, album, coverDataUrl: pendingCoverDataUrl || undefined,
          }).catch(() => {});
        }
        editingTrackId = null;
        pendingCoverDataUrl = '';
        closeSheet();
        syncPlayerUI();
        renderLibrary();
        showToast('Song updated');
      });
    });
  }

  async function deleteLocalTrack(id) {
    const idx = localTracks.findIndex(t => t.id === id);
    if (idx < 0) return;
    const removed = localTracks[idx];
    if (removed.audioUrl && removed.audioUrl.startsWith('blob:')) {
      URL.revokeObjectURL(removed.audioUrl);
    }
    localTracks.splice(idx, 1);
    state.favorites = state.favorites.filter(fid => fid !== id);
    state.recentIds = state.recentIds.filter(rid => rid !== id);
    state.customPlaylists.forEach(pl => {
      pl.trackIds = pl.trackIds.filter(tid => tid !== id);
    });
    queue = queue.filter(qid => qid !== id);
    saveState();
    if (LOCAL_DB) {
      await LOCAL_DB.deleteTrack(id).catch(() => {});
    }
    if (currentTrackId === id) {
      AUDIO.stop(true);
      currentTrackId = DATA.tracks[0].id;
    }
    syncPlayerUI();
    renderLibrary();
    showToast(`Deleted "${removed.title}"`);
  }

  // Local Audio File / Folder Upload — strictly inside Library tab
  const libUploadCard = $('add-local-audio-btn');
  const libUploadFrame = $('library-upload-frame');
  libUploadCard.addEventListener('click', (e) => {
    if (e.target.closest('#add-local-folder-btn')) return;
    openUploadSheet();
  });
  libUploadCard.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openUploadSheet();
    }
  });
  libUploadFrame.addEventListener('dragover', (e) => { e.preventDefault(); libUploadFrame.classList.add('is-dragover'); });
  libUploadFrame.addEventListener('dragleave', () => libUploadFrame.classList.remove('is-dragover'));
  libUploadFrame.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    libUploadFrame.classList.remove('is-dragover');
    $('global-drop-overlay').hidden = true;
    const files = Array.from(e.dataTransfer?.files || []).filter(isAudioFile);
    if (files.length) openUploadSheet(files);
    else showToast('Drop MP3, WAV, M4A, OGG or FLAC files');
  });
  $('add-local-folder-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('local-folder-input').click();
  });

  $('clear-local-btn').addEventListener('click', async () => {
    if (!localTracks.length) return;
    localTracks.forEach(t => {
      if (t.audioUrl && t.audioUrl.startsWith('blob:')) URL.revokeObjectURL(t.audioUrl);
    });
    const removedIds = new Set(localTracks.map(t => t.id));
    localTracks = [];
    state.favorites = state.favorites.filter(id => !removedIds.has(id));
    state.recentIds = state.recentIds.filter(id => !removedIds.has(id));
    state.customPlaylists.forEach(pl => { pl.trackIds = pl.trackIds.filter(id => !removedIds.has(id)); });
    saveState();
    if (LOCAL_DB) await LOCAL_DB.clearAllTracks().catch(() => {});
    if (removedIds.has(currentTrackId)) {
      AUDIO.stop(true);
      currentTrackId = DATA.tracks[0].id;
    }
    syncPlayerUI();
    renderLibrary();
    showToast('Cleared all uploaded songs');
  });

  function onPickedAudioFiles(fileList) {
    const files = Array.from(fileList || []).filter(isAudioFile);
    if (!files.length) {
      showToast('No supported audio files found');
      return;
    }
    if (!$('sheet-overlay').hidden && typeof window.__refreshUploadModal === 'function') {
      pendingUploadFiles = files;
      window.__refreshUploadModal();
    } else {
      openUploadSheet(files);
    }
  }

  $('local-audio-input').addEventListener('change', (e) => {
    onPickedAudioFiles(e.target.files);
    e.target.value = '';
  });

  $('local-folder-input').addEventListener('change', (e) => {
    onPickedAudioFiles(e.target.files);
    e.target.value = '';
  });

  $('local-cover-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    if (dataUrl) {
      pendingCoverDataUrl = dataUrl;
      const preview = $('upload-cover-img');
      if (preview) preview.src = dataUrl;
      showToast('Cover image selected');
    }
    e.target.value = '';
  });

  // Drag & Drop Audio Files anywhere inside the app (auto-switches to Library)
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
      dragDepth += 1;
      $('global-drop-overlay').hidden = false;
    }
  });
  window.addEventListener('dragover', (e) => {
    if (Array.from(e.dataTransfer?.types || []).includes('Files')) {
      e.preventDefault();
    }
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('global-drop-overlay').hidden = true;
  });
  window.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepth = 0;
    $('global-drop-overlay').hidden = true;
    const files = Array.from(e.dataTransfer.files).filter(isAudioFile);
    if (files.length) {
      navigate('library');
      openUploadSheet(files);
    } else {
      showToast('Drop MP3, WAV, M4A, OGG or FLAC audio files');
    }
  });

  // Profile Photo Upload (auto square-cropped & compressed for permanent localStorage save)
  function compressProfilePhoto(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const size = 256;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.84));
        };
        img.onerror = () => resolve('');
        img.src = String(reader.result || '');
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  const triggerPhotoPick = () => $('profile-photo-input').click();
  $('profile-photo-btn').addEventListener('click', triggerPhotoPick);
  $('change-photo-link').addEventListener('click', triggerPhotoPick);
  $('profile-photo-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await compressProfilePhoto(file);
    if (dataUrl) {
      state.userPhoto = dataUrl;
      saveState();
      updateGreetingAndProfile();
      showToast('Profile photo updated!');
    } else {
      showToast('Could not load that image');
    }
    e.target.value = '';
  });
  $('remove-photo-btn').addEventListener('click', () => {
    state.userPhoto = '';
    saveState();
    updateGreetingAndProfile();
    showToast('Profile photo reset');
  });

  // Profile Settings
  $('save-name-btn').addEventListener('click', () => {
    const val = $('profile-name-input').value.trim();
    if (!val) return;
    state.userName = val;
    saveState();
    updateGreetingAndProfile();
    showToast(`Welcome, ${val}`);
  });

  $('toggle-spatial').addEventListener('click', () => {
    state.settings.spatial = !state.settings.spatial;
    AUDIO.setSpatial(state.settings.spatial);
    saveState();
    updateGreetingAndProfile();
    showToast(state.settings.spatial ? 'Spatial Audio Enabled' : 'Stereo Direct Mode');
  });

  $('volume-slider').addEventListener('input', (e) => {
    const v = Number(e.target.value);
    state.settings.volume = v;
    AUDIO.setVolume(v);
    if (isYtAudioActive) sendYtCommand('setVolume', [Math.round(v * 100)]);
    $('volume-pct').textContent = `${Math.round(v * 100)}%`;
    saveState();
  });

  const sleepOptions = [0, 5, 15, 30];
  $('sleep-timer-btn').addEventListener('click', () => {
    const nextIdx = (sleepOptions.indexOf(sleepMinutesLeft) + 1) % sleepOptions.length;
    sleepMinutesLeft = sleepOptions[nextIdx];
    clearTimeout(sleepTimerId);
    if (sleepMinutesLeft > 0) {
      $('sleep-status').textContent = `Stops in ${sleepMinutesLeft} min`;
      sleepTimerId = setTimeout(() => {
        AUDIO.stop(false);
        sleepMinutesLeft = 0;
        $('sleep-status').textContent = 'Off';
        syncPlayerUI();
        showToast('Sleep timer ended — playback paused');
      }, sleepMinutesLeft * 60 * 1000);
      showToast(`Sleep timer set for ${sleepMinutesLeft} min`);
    } else {
      $('sleep-status').textContent = 'Off';
      showToast('Sleep timer turned off');
    }
  });

  $('reset-data-btn').addEventListener('click', async () => {
    localStorage.removeItem(STORAGE_KEY);
    if (LOCAL_DB) await LOCAL_DB.clearAllTracks().catch(() => {});
    location.reload();
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Escape' && isPlayerOpen) closePlayer();
    if (e.key === 'Escape' && !$('sheet-overlay').hidden) closeSheet();
    if (e.code === 'Space' && hasActiveTrack()) {
      e.preventDefault();
      togglePlayPause();
    }
  });

  AUDIO.onEnded = () => nextTrack(true);

  // Hero looping cyberpunk video controller (mobile autoplay-safe)
  const heroVideo = $('hero-video-bg');
  const heroCardEl = heroVideo ? heroVideo.closest('.hero-card') : null;
  if (heroVideo && heroCardEl) {
    heroVideo.muted = true;
    heroVideo.defaultMuted = true;
    heroVideo.playsInline = true;
    heroVideo.setAttribute('muted', '');
    heroVideo.setAttribute('playsinline', '');
    heroVideo.setAttribute('webkit-playsinline', '');
    const markVideoReady = () => heroCardEl.classList.add('video-ready');
    heroVideo.addEventListener('playing', markVideoReady);
    heroVideo.addEventListener('timeupdate', markVideoReady, { once: true });
    heroVideo.addEventListener('loadeddata', () => {
      markVideoReady();
      if (currentView === 'home' && !isPlayerOpen) heroVideo.play().catch(() => {});
    });
    heroVideo.addEventListener('error', () => {
      heroCardEl.classList.remove('video-ready');
    });
    heroVideo.play().catch(() => {});
  }

  // Native Media Session API (Browser / PWA Lock Screen & Notification Bar) + Android Native Notification Bridge
  function updateMediaSessionAndNotification(track, playing, active) {
    if ('mediaSession' in navigator && active && track) {
      try {
        const absCover = track.cover.startsWith('data:') || track.cover.startsWith('http')
          ? track.cover
          : new URL(track.cover, location.href).href;
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title || 'Xico',
          artist: track.artist || 'Xico Music',
          album: track.album || 'Xico',
          artwork: [
            { src: absCover, sizes: '512x512', type: 'image/jpeg' },
          ],
        });
        navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      } catch (_) {}
    }

    // Native Android Foreground Service Notification Bar Bridge (Xico.apk)
    if (window.XicoAndroid && typeof window.XicoAndroid.updateNotification === 'function') {
      clearTimeout(window.__xicoNotifTimer);
      window.__xicoNotifTimer = setTimeout(() => {
        try {
          if (active && track) {
            const durMs = Math.max(0, Math.round((getActiveDuration() || track.duration || 0) * 1000));
            const posMs = Math.max(0, Math.round((getActiveTime() || 0) * 1000));
            window.XicoAndroid.updateNotification(
              String(track.title || 'Xico'),
              String(track.artist || 'Xico Music'),
              Boolean(playing),
              String(track.cover || ''),
              durMs,
              posMs
            );
          } else if (typeof window.XicoAndroid.clearNotification === 'function') {
            window.XicoAndroid.clearNotification();
          }
        } catch (_) {}
      }, 60);
    }
  }

  // Register Media Session hardware / notification actions once
  if ('mediaSession' in navigator) {
    const safeAction = (name, fn) => {
      try { navigator.mediaSession.setActionHandler(name, fn); } catch (_) {}
    };
    safeAction('play', () => { if (!isTrackPlaying()) togglePlayPause(); });
    safeAction('pause', () => { if (isTrackPlaying()) togglePlayPause(); });
    safeAction('previoustrack', () => prevTrack());
    safeAction('nexttrack', () => nextTrack(false));
    safeAction('seekto', (details) => {
      if (details && typeof details.seekTime === 'number') {
        if (isYtAudioActive) {
          ytOffsetSec = details.seekTime;
          ytStartWall = performance.now();
          sendYtCommand('seekTo', [details.seekTime, true]);
        } else {
          AUDIO.seek(details.seekTime);
        }
      }
    });
  }

  // Expose controls globally so Android Notification Bar buttons & seekbar can control playback
  window.__xicoRemote = {
    togglePlay: () => togglePlayPause(),
    next: () => nextTrack(false),
    prev: () => prevTrack(),
    seekTo: (sec) => {
      if (typeof sec !== 'number' || Number.isNaN(sec)) return;
      const target = Math.max(0, Math.min(getActiveDuration() || sec, sec));
      if (isYtAudioActive) {
        ytOffsetSec = target;
        ytStartWall = performance.now();
        sendYtCommand('seekTo', [target, true]);
      } else {
        AUDIO.seek(target);
      }
      updateMediaSessionAndNotification(findTrack(currentTrackId), isTrackPlaying(), hasActiveTrack());
    },
  };

  // 4-Card Swipeable Hero Carousel dots + Play Mix / Artist actions
  const heroCarousel = $('hero-carousel');
  const heroDots = document.querySelectorAll('#hero-dots .hero-dot');
  if (heroCarousel && heroDots.length) {
    let dotTimer = null;
    heroCarousel.addEventListener('scroll', () => {
      clearTimeout(dotTimer);
      dotTimer = setTimeout(() => {
        const idx = Math.max(0, Math.min(heroDots.length - 1, Math.round(heroCarousel.scrollLeft / (heroCarousel.clientWidth || 1))));
        heroDots.forEach((d, i) => d.classList.toggle('is-active', i === idx));
      }, 40);
    }, { passive: true });
    heroDots.forEach(dot => {
      dot.addEventListener('click', () => {
        const i = Number(dot.dataset.slide || 0);
        heroCarousel.scrollTo({ left: i * (heroCarousel.clientWidth + 12), behavior: 'smooth' });
      });
    });
  }
  document.querySelectorAll('[data-hero-play]').forEach(btn => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.heroPlay;
      const all = allTracks();
      let ids = [];
      let ctx = 'Featured Mix';
      if (k === 'sai') {
        ids = all.filter(t => /sai abhyankkar/i.test(t.artist)).map(t => t.id);
        ctx = 'Sai Abhyankkar Essentials';
      } else if (k === 'alan') {
        ids = all.filter(t => /alan walker/i.test(t.artist)).map(t => t.id);
        ctx = 'Alan Walker Drive';
      } else if (k === 'tamil') {
        ids = all.filter(t => /tamil|indie/i.test(`${t.genre} ${t.mood} ${t.album}`)).map(t => t.id);
        ctx = 'Tamil Indie Vault';
      }
      if (!ids.length) ids = all.map(t => t.id);
      playTrack(ids[0], { context: ctx, newQueue: ids, openPlayer: true });
    });
  });
  document.querySelectorAll('[data-hero-artist]').forEach(btn => {
    btn.addEventListener('click', () => {
      openArtistPage(btn.dataset.heroArtist);
    });
  });

  // Header All / Music / Podcasts filter pills
  document.querySelectorAll('#header-filter-pills .hf-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('#header-filter-pills .hf-pill').forEach(p => {
        const active = p === pill;
        p.classList.toggle('is-active', active);
        p.setAttribute('aria-selected', String(active));
      });
      const mode = pill.dataset.hfilter;
      if (mode === 'podcasts') {
        navigate('podcasts');
      } else if (mode === 'music') {
        if (currentView !== 'explore') navigate('explore');
      } else {
        if (currentView !== 'home') navigate('home');
      }
    });
  });

  // Profile dedicated sub-pages (Account, Notifications, Security, Theme, Help)
  function getPrefs() {
    try { return JSON.parse(localStorage.getItem('xico_prefs') || '{}'); } catch (_) { return {}; }
  }
  function savePref(k, v) {
    const p = getPrefs();
    p[k] = v;
    try { localStorage.setItem('xico_prefs', JSON.stringify(p)); } catch (_) {}
    applyThemePrefs(p);
  }
  function applyThemePrefs(p = getPrefs()) {
    const moonImg = document.querySelector('.moon-bg-img');
    if (moonImg) {
      moonImg.style.animationPlayState = p.moonAnim === false ? 'paused' : 'running';
      moonImg.style.opacity = p.themeMode === 'oled' ? '0' : p.themeMode === 'mist' ? '1' : '0.92';
    }
    const scrim = document.querySelector('.moon-bg-scrim');
    if (scrim) {
      scrim.style.background = p.themeMode === 'oled' ? '#000000' : '';
    }
  }
  applyThemePrefs();

  function openSettingsSubpage(key) {
    const titleEl = $('settings-page-title');
    const bodyEl = $('settings-page-body');
    const backBtn = $('settings-back-btn');
    if (!titleEl || !bodyEl) return;
    if (backBtn) backBtn.onclick = () => navigate('profile');

    const prefs = getPrefs();
    const titles = {
      account: 'Account',
      notifications: 'Notifications',
      security: 'Security',
      theme: 'Theme',
      help: 'Help & Support',
    };
    titleEl.textContent = titles[key] || 'Settings';

    const toggleRow = (id, icon, title, sub, checked) => `
      <div class="setting-row">
        <div class="setting-left">
          <div class="setting-icon"><span class="material-symbols-outlined icon-filled">${icon}</span></div>
          <div>
            <div class="track-title" style="font-size:14px;">${title}</div>
            <div class="track-sub">${sub}</div>
          </div>
        </div>
        <button type="button" role="switch" data-pref-toggle="${id}" class="switch" aria-checked="${checked ? 'true' : 'false'}"></button>
      </div>`;

    if (key === 'account') {
      const q = prefs.audioQuality || 'Lossless 24-bit';
      bodyEl.innerHTML = `
        <div class="glass-panel sp-card">
          <div class="sp-card-label">PROFILE</div>
          <div class="sp-profile-line">
            <img src="${esc($('profile-avatar-img')?.src || 'assets/images/avatar-maya.png')}" alt="Profile" />
            <div>
              <div class="track-title" style="font-size:16px;">${esc(state.profileName || 'ROHAN')}</div>
              <div class="track-sub">Xico Local Offline · ${esc(q)}</div>
            </div>
          </div>
        </div>
        <div class="glass-panel sp-card">
          <div class="sp-card-label">AUDIO QUALITY</div>
          <div class="sp-quality-row">
            ${['Standard', 'High', 'Lossless 24-bit'].map(opt => `
              <button type="button" class="sp-pill-opt ${q === opt ? 'is-active' : ''}" data-quality="${opt}">${opt}</button>
            `).join('')}
          </div>
        </div>
        <div class="glass-panel sp-card">
          <div class="sp-card-label">PLAYBACK</div>
          ${toggleRow('spatialMode', 'spatial_audio', 'Spatial Audio Panning', 'Subtle 3D stereo drift & warm reverb', state.settings.spatial)}
          <div class="divider"></div>
          ${toggleRow('autoplay', 'autoplay', 'Autoplay Next Track', 'Keep music flowing automatically', prefs.autoplay !== false)}
          <div class="divider"></div>
          <div class="setting-row">
            <div class="setting-left">
              <div class="setting-icon"><span class="material-symbols-outlined">bedtime</span></div>
              <div>
                <div class="track-title" style="font-size:14px;">Sleep Timer</div>
                <div class="track-sub" id="sp-sleep-status">${esc($('sleep-status')?.textContent || 'Off')}</div>
              </div>
            </div>
            <button type="button" class="btn-glass btn-sm" id="sp-sleep-btn">Cycle</button>
          </div>
        </div>
      `;
      bodyEl.querySelectorAll('[data-quality]').forEach(b => {
        b.addEventListener('click', () => {
          savePref('audioQuality', b.dataset.quality);
          showToast(`Audio quality: ${b.dataset.quality}`);
          openSettingsSubpage('account');
        });
      });
      const sleepBtn = bodyEl.querySelector('#sp-sleep-btn');
      if (sleepBtn) sleepBtn.addEventListener('click', () => {
        $('sleep-timer-btn')?.click();
        setTimeout(() => {
          const s = bodyEl.querySelector('#sp-sleep-status');
          if (s) s.textContent = $('sleep-status')?.textContent || 'Off';
        }, 50);
      });
    } else if (key === 'notifications') {
      bodyEl.innerHTML = `
        <div class="glass-panel sp-card">
          <div class="sp-card-label">ALERTS &amp; CONTROLS</div>
          ${toggleRow('notifPlayback', 'music_note', 'Now Playing Notification', 'Media controls & seekbar in status bar', prefs.notifPlayback !== false)}
          <div class="divider"></div>
          ${toggleRow('notifReleases', 'new_releases', 'New Releases & Artists', 'Fresh drops from followed artists', prefs.notifReleases !== false)}
          <div class="divider"></div>
          ${toggleRow('notifAI', 'auto_awesome', 'AI Mix Suggestions', 'Personalized late-night mood mixes', prefs.notifAI !== false)}
          <div class="divider"></div>
          ${toggleRow('notifPodcasts', 'podcasts', 'Podcast Episodes', 'Updates when new episodes arrive', prefs.notifPodcasts !== false)}
        </div>
        <div class="glass-panel sp-card">
          <div class="sp-card-label">RECENT ACTIVITY</div>
          ${(DATA.notifications || []).map(n => `
            <div class="sp-notif-item">
              <span class="material-symbols-outlined icon-filled">${esc(n.icon)}</span>
              <div style="flex:1;min-width:0;">
                <div class="track-title" style="font-size:13.5px;">${esc(n.title)}</div>
                <div class="track-sub" style="white-space:normal;">${esc(n.text)}</div>
              </div>
              <span class="track-duration">${esc(n.time)}</span>
            </div>
          `).join('')}
        </div>
      `;
    } else if (key === 'security') {
      bodyEl.innerHTML = `
        <div class="glass-panel sp-card">
          <div class="sp-card-label">PROTECTION STATUS</div>
          <div class="sp-status-banner">
            <span class="material-symbols-outlined icon-filled" style="font-size:26px;">verified_user</span>
            <div>
              <div class="track-title">Your library is private &amp; offline</div>
              <div class="track-sub">Uploaded songs &amp; profile photo stay strictly on this device.</div>
            </div>
          </div>
        </div>
        <div class="glass-panel sp-card">
          <div class="sp-card-label">CONTROLS</div>
          ${toggleRow('appLock', 'lock', 'App Lock PIN (Local)', 'Require quick confirmation for data reset', Boolean(prefs.appLock))}
          <div class="divider"></div>
          <div class="setting-row">
            <div class="setting-left">
              <div class="setting-icon"><span class="material-symbols-outlined">devices</span></div>
              <div>
                <div class="track-title" style="font-size:14px;">Active Device</div>
                <div class="track-sub">This device · Offline session</div>
              </div>
            </div>
            <span class="lib-access-pill">ACTIVE</span>
          </div>
          <div class="divider"></div>
          <div class="setting-row">
            <div class="setting-left">
              <div class="setting-icon"><span class="material-symbols-outlined">delete_sweep</span></div>
              <div>
                <div class="track-title" style="font-size:14px;">Clear Listening History</div>
                <div class="track-sub">Reset recently played songs list</div>
              </div>
            </div>
            <button type="button" class="btn-glass btn-sm" id="sp-clear-hist">Clear</button>
          </div>
        </div>
      `;
      bodyEl.querySelector('#sp-clear-hist')?.addEventListener('click', () => {
        state.recentIds = [];
        saveState();
        showToast('Listening history cleared');
      });
    } else if (key === 'theme') {
      const mode = prefs.themeMode || 'moon';
      bodyEl.innerHTML = `
        <div class="glass-panel sp-card">
          <div class="sp-card-label">APPEARANCE</div>
          <div class="sp-theme-grid">
            ${[
              { id: 'moon', name: 'Moonlight', desc: 'Black + Crescent Moon', bg: 'linear-gradient(145deg,#000,#2a2a32)' },
              { id: 'oled', name: 'Pure OLED', desc: 'True #000000 black', bg: '#000000' },
              { id: 'mist', name: 'Silver Mist', desc: 'Brighter moon glow', bg: 'linear-gradient(145deg,#0d0d10,#52525b)' },
            ].map(t => `
              <button type="button" class="sp-theme-card ${mode === t.id ? 'is-active' : ''}" data-tmode="${t.id}">
                <span class="sp-theme-swatch" style="background:${t.bg};"></span>
                <span class="track-title" style="font-size:13.5px;">${t.name}</span>
                <span class="track-sub" style="font-size:11px;">${t.desc}</span>
              </button>
            `).join('')}
          </div>
        </div>
        <div class="glass-panel sp-card">
          <div class="sp-card-label">VISUAL EFFECTS</div>
          ${toggleRow('moonAnim', 'motion_photos_on', 'Moon Background Animation', 'Gentle 22s breathing drift', prefs.moonAnim !== false)}
        </div>
      `;
      bodyEl.querySelectorAll('[data-tmode]').forEach(b => {
        b.addEventListener('click', () => {
          savePref('themeMode', b.dataset.tmode);
          showToast(`Theme updated: ${b.dataset.tmode}`);
          openSettingsSubpage('theme');
        });
      });
    } else if (key === 'help') {
      const faqs = [
        { q: 'How do I upload local MP3 songs?', a: 'Open Library, scroll to the bottom Upload bar, and choose songs or a folder. Files stay saved offline in your device.' },
        { q: 'How do I install Xico on iPhone?', a: 'Upload xico-music-app-netlify.zip to Netlify Drop, open the HTTPS link in Safari, tap Share → Add to Home Screen.' },
        { q: 'How do I open an Artist Page?', a: 'Tap the artist name inside the full-screen player or any artist in Trending Artists on Home.' },
        { q: 'How do background controls work?', a: 'Play any song and pull down the phone notification shade for Play/Pause, Next, Previous, and live seekbar.' },
      ];
      bodyEl.innerHTML = `
        <div class="glass-panel sp-card">
          <div class="sp-card-label">FREQUENTLY ASKED QUESTIONS</div>
          ${faqs.map(f => `
            <details class="sp-faq">
              <summary>${esc(f.q)}</summary>
              <p>${esc(f.a)}</p>
            </details>
          `).join('')}
        </div>
        <div class="glass-panel sp-card">
          <div class="sp-card-label">ABOUT XICO</div>
          <div class="setting-row">
            <div>
              <div class="track-title">Xico Music Studio</div>
              <div class="track-sub">Version 2.0.0 · Monochrome Edition</div>
            </div>
            <button type="button" class="btn-primary btn-sm" id="sp-reset-app">Reset Data</button>
          </div>
        </div>
      `;
      bodyEl.querySelector('#sp-reset-app')?.addEventListener('click', () => {
        $('reset-data-btn')?.click();
      });
    }

    bodyEl.querySelectorAll('[data-pref-toggle]').forEach(sw => {
      sw.addEventListener('click', () => {
        const id = sw.dataset.prefToggle;
        const next = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', String(next));
        if (id === 'spatialMode') {
          $('toggle-spatial')?.click();
        } else {
          savePref(id, next);
          showToast(`${next ? 'Enabled' : 'Disabled'}`);
        }
      });
    });

    navigate('settings');
  }

  // Profile clean vertical menu handlers
  document.querySelectorAll('[data-pmenu]').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.pmenu;
      if (key === 'logout') {
        openSheet('Log Out', (body) => {
          body.innerHTML = `
            <p class="track-sub" style="white-space:normal; font-size:13.5px; line-height:1.5;">
              You are using Xico's offline local profile. Logging out will keep your uploaded songs safe.
            </p>
            <div style="display:flex; gap:10px; margin-top:12px;">
              <button type="button" class="btn-glass" style="flex:1;" id="logout-cancel">Cancel</button>
              <button type="button" class="btn-primary" style="flex:1;" id="logout-confirm">Reset Session</button>
            </div>
          `;
          body.querySelector('#logout-cancel').onclick = closeSheet;
          body.querySelector('#logout-confirm').onclick = () => {
            closeSheet();
            showToast('Local session refreshed');
          };
        });
        return;
      }
      openSettingsSubpage(key);
    });
  });

  const premiumBtn = $('profile-premium-btn');
  if (premiumBtn) {
    premiumBtn.addEventListener('click', () => {
      showToast('Xico Premium — Coming soon!');
    });
  }

  // Prevent accidental Safari gesture zoom (no blocking touchmove/touchend listeners so 90/120fps scroll stays instant!)
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });

  // Smooth global song-tap ripple + spring feedback across all cards & rows
  document.addEventListener('click', (ev) => {
    const target = ev.target && ev.target.closest('.track-row, .album-row, .recent-card, .playlist-circle-card, .lib-square-card, .lib-wide-card');
    if (target && !ev.target.closest('.mini-action-btn, .lib-card-del')) {
      triggerSongTapFX(target, ev);
    }
  }, true);

  // Smooth Splash Screen dismissal (logo-only quick animation)
  const splashEl = $('splash-screen');
  if (splashEl) {
    setTimeout(() => {
      splashEl.classList.add('is-leaving');
      setTimeout(() => { splashEl.hidden = true; }, 440);
    }, 1150);
  }

  // Initial render
  updateGreetingAndProfile();
  updateMiniPlayerVisibility();
  renderHome();
  renderExplore();
  renderChat();
  startVisualizer();
  hydrateLocalTracks();

  // Register Service Worker (PWA)
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
