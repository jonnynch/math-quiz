// Settings window, Profiles window and the "Who's playing?" selectors.
(function (root) {
  'use strict';

  const Store = root.MQStore;
  const Q = root.MQQuestions;
  const Trophies = root.MQTrophies;
  const Parent = root.MQParent;
  const Report = root.MQReport;
  const $ = (id) => document.getElementById(id);
  let lastFocus = null;
  let expandedId = null;
  let deleteFlow = false;   // true while the parent question / final confirmation for a profile deletion is open
  let chosenAvatar = Store.AVATARS[0];

  const api = {
    // game.js sets this: called with (playerNumber, profileOrNull) after a profile is picked.
    onProfileChosen: null,

    // The profile's sticker book as a picker (categories, tabs, previews); onPick(sticker) runs for a collected sticker.
    stickerPicker(profile, onPick) { return stickerSection(profile, { onPick }); },

    selectedProfile(playerNumber) {
      const select = $('profile' + playerNumber);
      return select && select.value ? Store.getProfile(select.value) : null;
    },

    // Solo has no Player 2: clear that selection so Player 1 is not blocked from a profile chosen in a previous 1 vs 1 game.
    resetPlayerTwo() {
      const select = $('profile2');
      if (select) select.value = '';
      syncDuplicates();
    },

    refreshProfileSelects() {
      [1, 2].forEach(n => {
        const select = $('profile' + n);
        const keep = select.value;
        select.innerHTML = '';
        const guest = document.createElement('option');
        guest.value = '';
        guest.textContent = 'Guest (progress not saved)';
        select.append(guest);
        Store.getProfiles().forEach(p => {
          const option = document.createElement('option');
          option.value = p.id;
          option.textContent = `${Store.profileIcon(p)} ${p.name}`;
          select.append(option);
        });
        select.value = Store.getProfile(keep) ? keep : '';
      });
      syncDuplicates();
    }
  };

  // The same profile cannot be chosen for both players.
  function syncDuplicates() {
    [[1, 2], [2, 1]].forEach(([mine, other]) => {
      const taken = $('profile' + other).value;
      $('profile' + mine).querySelectorAll('option').forEach(option => {
        option.disabled = !!taken && option.value === taken;
      });
    });
  }

  // ---------- settings ----------
  function applySettings() {
    const settings = Store.getSettings();
    document.documentElement.dataset.palette = settings.palette;
    document.documentElement.dataset.text = settings.text;
    // The 🔊 Listen buttons are drawn on every board but only shown while read-aloud is on (see style.css).
    document.documentElement.dataset.readAloud = settings.readAloud;
    const speech = !!(root.MQAudio && root.MQAudio.speechSupported());
    document.querySelectorAll('[data-setting=readAloud]').forEach(button => { button.disabled = !speech; });
    $('readAloudHelp').classList.toggle('hidden', !speech);
    $('readAloudUnavailable').classList.toggle('hidden', speech);
    document.querySelectorAll('.seg-button').forEach(button => {
      const on = settings[button.dataset.setting] === button.dataset.value;
      button.classList.toggle('selected', on);
      button.setAttribute('aria-pressed', String(on));
    });
  }

  // Cloud backup status (read only; cloud.js does the work). Plain text only: the device key is never shown.
  function renderCloudStatus() {
    const Cloud = root.MQCloud;
    if (!Cloud || !Cloud.getStatus || !$('cloudEnabled')) return;
    const s = Cloud.getStatus();
    const off = { origin: 'Off (only on the main game website)', storage: 'Off (this browser cannot keep the device key)', user: 'Off (default until a parent turns it on)' };
    const states = { waiting: 'Waiting to sync', syncing: 'Syncing…', synced: 'Synced', failed: 'Sync failed' };
    $('cloudEnabled').textContent = s.enabled ? (s.paused ? 'On (paused)' : 'On') : (off[s.reason] || 'Off');
    $('cloudDevice').textContent = s.registered ? 'Registered' : (s.enabled ? 'Not registered yet' : 'Not registered');
    $('cloudSyncState').textContent = s.enabled ? (states[s.syncState] || '') : 'Off';
    $('cloudLast').textContent = s.lastBackupAt ? new Date(s.lastBackupAt).toLocaleString() : 'Never';
    $('cloudError').textContent = s.error || 'None';
    const toggle = $('cloudToggle');
    toggle.classList.toggle('hidden', !Cloud.setEnabled);
    const on = s.backupOn !== false;
    toggle.setAttribute('aria-checked', String(on));
    toggle.textContent = on ? 'Turn off sync' : 'Turn on sync';
    $('cloudKeyActions').classList.toggle('hidden', !Cloud.revealKey);
  }

  // ---------- cloud backup controls ----------
  // On/Off is a plain setting. Showing or changing the device key is parent-only: the typed parent question first (like
  // deleting a profile), and cloud.js re-checks the verification. Cancelling or closing Settings changes nothing.
  const CLOUD_ERRORS = {
    parent: 'Parent verification is needed first. Nothing was changed.',
    invalid: 'That is not a device key. A device key starts with mqk_.',
    rejected: 'The cloud did not accept that key. Nothing was changed.',
    same: 'That is already this device\'s key. Nothing was changed.',
    offline: 'You are offline. Nothing was changed.',
    network: 'Could not reach the cloud. Nothing was changed.',
    busy: 'The cloud is busy. Please wait a moment. Nothing was changed.',
    unsupported: 'The cloud service cannot check keys yet, so nothing was changed.',
    unavailable: 'Cloud backup is not available here. Nothing was changed.',
    storage: 'This browser would not save the change, so nothing was changed.',
    server: 'The cloud is not answering. Nothing was changed.',
    none: 'This device has no key yet. It is created with the first backup.',
    confirm: 'Please confirm first. Nothing was changed.',
    game: 'A game is in progress. Finish it first, then try again. Nothing was changed.',
    missing: 'That profile is no longer in the cloud. Nothing was changed.',
    bad_data: 'The cloud data could not be used (it is damaged or not valid). Nothing was changed.',
    schema: 'The cloud data was made by a newer version of the game. Please update the game first. Nothing was changed.',
    full: 'There is not enough room for these profiles on this device. Nothing was changed.',
    replace: 'Please confirm which profiles may be replaced. Nothing was changed.',
    refused: 'The cloud did not accept this profile. Nothing was changed there.',
    changed: 'The cloud changed again while you were choosing. Please review the updates again.',
    changed_here: 'This profile also changed on this device, so nothing was replaced. A parent can choose in Settings.',
    empty: 'Nothing was chosen. Nothing was changed.',
    unexpected: 'Something went wrong. Nothing was changed.'
  };
  const cloudError = (code) => CLOUD_ERRORS[code] || 'Something went wrong. Nothing was changed.';
  let cloudFlow = false;
  let stopCloudParentTimer = () => {};

  function cloudMessage(text, kind) {
    const node = $('cloudKeyMessage');
    node.textContent = text;
    node.classList.toggle('hidden', !text);
    node.classList.toggle('error', kind === 'error');
    node.classList.toggle('good', kind === 'good');
  }

  function hideCloudParent() {
    stopCloudParentTimer();
    stopCloudParentTimer = () => {};
    const host = $('cloudParent');
    host.innerHTML = '';
    host.classList.add('hidden');
    if (cloudFlow) { cloudFlow = false; Parent.lock(); }   // one verification per key action
  }

  function askParentForCloud(help, onUnlocked) {
    hideCloudParent();
    cloudMessage('');
    Parent.lock();   // always a fresh question
    cloudFlow = true;
    const host = $('cloudParent');
    const body = element('div');
    const cancel = element('button', 'secondary-button small', 'Cancel');
    cancel.type = 'button';
    cancel.id = 'cloudCancelButton';
    cancel.addEventListener('click', hideCloudParent);
    host.append(body, cancel);
    host.classList.remove('hidden');
    stopCloudParentTimer = renderParentChallenge(body, { prefix: 'cloudParent', help, onUnlocked: () => onUnlocked(body) });
  }

  function showCloudKey(body) {
    const result = root.MQCloud.revealKey();
    if (!result.ok) { hideCloudParent(); cloudMessage(cloudError(result.error), 'error'); return; }
    body.innerHTML = '';
    body.append(element('p', 'setting-title', '🔑 Device key'));
    body.append(element('p', 'setting-help', 'Anyone with this key can use this cloud backup space. Keep it private and safe.'));
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'cloudKeyText';
    input.readOnly = true;
    input.value = result.key;
    input.setAttribute('aria-label', 'Device key');
    const copy = element('button', 'primary-button compact', 'Copy key');
    copy.type = 'button';
    copy.id = 'cloudCopyKeyButton';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(input.value); cloudMessage('Device key copied.', 'good'); } catch (error) {
        input.focus(); input.select(); cloudMessage('Select the key above and copy it.', '');   // no clipboard on plain http://
      }
    });
    body.append(input, copy);
    Parent.lock();   // the verification is used up; Cancel or closing Settings hides the key
    cloudFlow = false;
  }

  function showCloudConnect(body) {
    body.innerHTML = '';
    body.append(element('p', 'setting-title', 'Use another device key'));
    body.append(element('p', 'setting-help', 'Paste a key from another device to use its cloud data space. The key is checked with the cloud first.'));
    const input = document.createElement('input');
    input.type = 'text';
    input.id = 'cloudKeyInput';
    input.maxLength = 60;
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('aria-label', 'Device key to connect to');
    const check = element('button', 'primary-button compact', 'Check key');
    check.type = 'button';
    check.id = 'cloudCheckButton';
    const note = element('p', 'setting-help error hidden');
    note.id = 'cloudConnectMessage';
    note.setAttribute('role', 'alert');
    body.append(input, check, note);
    check.addEventListener('click', async () => {
      check.disabled = true;
      note.classList.add('hidden');
      const result = await root.MQCloud.checkKey(input.value);
      check.disabled = false;
      if (!result.ok) { note.textContent = cloudError(result.error); note.classList.remove('hidden'); return; }
      showCloudSwitchConfirm(body, result);
    });
  }

  function showCloudSwitchConfirm(body, checked) {
    body.innerHTML = '';
    body.append(element('p', 'setting-title', '⚠️ Switch to a different cloud data space?'));
    body.append(element('p', 'setting-help', `The key works${checked.profiles ? ` (${checked.profiles} profile${checked.profiles === 1 ? '' : 's'} found there)` : ''}. If you continue:`));
    const list = element('ul', 'setting-help');
    [
      'Everything saved on this device stays exactly as it is.',
      'Nothing is uploaded to the new space automatically. Cloud backup is switched off until you turn it on.',
      'This device stops using its current key. Make sure the current key is saved if you may want it again.'
    ].forEach(text => list.append(element('li', '', text)));
    body.append(list);
    const confirm = element('button', 'secondary-button small danger', 'Switch cloud data space');
    confirm.type = 'button';
    confirm.id = 'cloudSwitchConfirmButton';
    confirm.addEventListener('click', async () => {
      confirm.disabled = true;
      const result = await root.MQCloud.connectKey(checked.key, { confirmed: true });
      renderCloudStatus();
      if (!result.ok) { hideCloudParent(); cloudMessage(cloudError(result.error), 'error'); return; }
      cloudMessage('Connected to the new cloud data space. Cloud backup is off. Turn it on when you want this device to back up there.', 'good');
      if (result.profiles) { openCloudChooser(body, false, true); return; }   // same parent check: offer to restore what is already there
      hideCloudParent();
    });
    body.append(confirm);
  }


  // ---------- updates from other devices (download after a parent confirms) ----------
  const CLOUD_KINDS = { new: 'new in the cloud', update: 'newer in the cloud', conflict: 'changed on both devices', current: 'already up to date' };
  const SETTINGS_HINT = 'Colours, text size, sound and install';

  // Simple prompt for an ordinary update (a profile that is new or newer in the cloud and unchanged here): Update now / Later.
  // A profile changed on both devices keeps the parent-only review (Settings > Cloud). `cloudNote` is the brief result message.
  let cloudNote = null;
  let cloudNoteTimer = null;
  const UPDATE_TEXT = 'An updated profile is available from another device. Would you like to update it now?';
  const CONFLICT_TEXT = 'A profile was changed on this device and on another device. A parent needs to choose which one to keep.';
  const shownUpdates = () => {
    const fresh = root.MQCloud.getUpdates().filter(u => !u.declined);
    const ordinary = fresh.filter(u => u.kind === 'new' || u.kind === 'update');
    return ordinary.length ? { mode: 'update', ids: ordinary.map(u => u.id) } : { mode: 'review', ids: fresh.map(u => u.id) };
  };

  function renderCloudUpdates() {
    const Cloud = root.MQCloud;
    if (!Cloud || !Cloud.getUpdates || !$('cloudUpdateBanner')) return;
    const list = Cloud.getUpdates();
    const shown = shownUpdates();
    const banner = $('cloudUpdateBanner');
    const go = $('cloudBannerDownload');
    const later = $('cloudBannerLater');
    const show = !!cloudNote || shown.ids.length > 0;
    banner.classList.toggle('hidden', !show);   // also hidden by CSS during a game
    $('cloudUpdateText').textContent = cloudNote ? cloudNote.text : !shown.ids.length ? '' : shown.mode === 'update' ? UPDATE_TEXT : CONFLICT_TEXT;
    go.classList.toggle('hidden', !!cloudNote);
    later.classList.toggle('hidden', !!cloudNote);
    go.textContent = shown.mode === 'update' ? 'Update now' : 'Review';
    later.textContent = 'Later';
    $('cloudUpdatesInfo').textContent = list.length ? `Waiting in the cloud: ${list.map(u => `${u.name} (${CLOUD_KINDS[u.kind]})`).join(', ')}.` : 'No cloud updates are waiting.';
    $('cloudReviewButton').classList.toggle('hidden', !list.length);
    const hint = $('settingsButton').querySelector('small');
    if (hint) hint.textContent = list.length ? `Cloud updates waiting (${list.length}) · ${SETTINGS_HINT}` : SETTINGS_HINT;
  }

  function noteCloud(text, ms) {
    clearTimeout(cloudNoteTimer);
    cloudNote = text ? { text } : null;
    if (text && ms) cloudNoteTimer = setTimeout(() => noteCloud(''), ms);
    renderCloudUpdates();
  }

  async function updateNowFromBanner() {
    const Cloud = root.MQCloud;
    noteCloud('Updating…');
    const result = await Cloud.applyUpdates();
    if (result.ok) noteCloud(result.restored ? 'Profile updated.' : 'Already up to date.', 3000);
    else noteCloud(`Could not update. ${cloudError(result.error)}`, 6000);
  }

  // One row per cloud profile: Not now / Download (replace) / Keep this device's data. Nothing is chosen for the parent when
  // both sides changed. Replacing a profile that exists here needs a second, explicit confirmation.
  function showCloudChooser(body, items, intro) {
    const Cloud = root.MQCloud;
    body.innerHTML = '';
    body.append(element('p', 'setting-title', 'Cloud profiles'));
    body.append(element('p', 'setting-help', intro));
    const rows = items.map(item => {
      const row = element('div', 'cloud-choice');
      row.append(element('span', 'cloud-choice-name', `${item.avatar} ${item.name}`.trim()));
      row.append(element('small', 'setting-help', item.kind === 'conflict' ? 'Changed on both devices: choose which data to keep.'
        : item.localExists ? `Also on this device${item.kind === 'current' ? ' (already up to date)' : ''}.`
        : item.sameName ? 'A profile with this name is already on this device; the new one will be renamed.' : 'Not on this device yet.'));
      const select = element('select');
      select.id = 'cloudChoice_' + item.id;
      select.setAttribute('aria-label', `What to do with ${item.name}`);
      [['skip', 'Not now'], ['cloud', item.localExists ? 'Use cloud data (replaces this device’s)' : 'Download'], ...(item.localExists ? [['local', 'Keep this device’s data (replaces cloud)']] : [])]
        .forEach(([value, label]) => { const o = element('option', '', label); o.value = value; select.append(o); });
      select.value = item.kind === 'new' || item.kind === 'update' ? 'cloud' : 'skip';
      row.append(select);
      body.append(row);
      return { item, select };
    });
    const message = element('p', 'setting-help hidden');
    message.id = 'cloudChooserMessage';
    message.setAttribute('role', 'status');
    const apply = element('button', 'secondary-button small', 'Apply choices');
    apply.id = 'cloudApplyButton';
    apply.type = 'button';
    const skipAll = element('button', 'secondary-button small', 'Not now');
    skipAll.id = 'cloudSkipButton';
    skipAll.type = 'button';
    skipAll.addEventListener('click', () => { Cloud.declineUpdates(); hideCloudParent(); renderCloudStatus(); renderCloudUpdates(); });
    const say = (text, kind) => { message.textContent = text; message.classList.toggle('hidden', !text); message.classList.toggle('error', kind === 'error'); };

    async function run(choices) {
      apply.disabled = true;
      const cloudIds = choices.filter(c => c.value === 'cloud').map(c => c.item.id);
      const replaceIds = choices.filter(c => c.value === 'cloud' && c.item.localExists).map(c => c.item.id);
      const result = cloudIds.length ? await Cloud.restore(cloudIds, { confirmed: true, replaceIds }) : { ok: true, restored: 0 };
      if (!result.ok) { apply.disabled = false; say(cloudError(result.error), 'error'); return; }
      let problem = '';
      for (const c of choices.filter(x => x.value === 'local')) {
        const kept = await Cloud.keepLocal(c.item.id, { confirmed: true });
        if (!kept.ok) problem = cloudError(kept.error);
      }
      Cloud.declineUpdates(choices.filter(c => c.value === 'skip').map(c => c.item.id));
      if (result.restored) { api.refreshProfileSelects(); expandedId = null; renderProfiles(); }
      hideCloudParent();
      renderCloudStatus();
      renderCloudUpdates();
      cloudMessage(problem || (result.restored ? `Downloaded ${result.restored} profile${result.restored === 1 ? '' : 's'} from the cloud.${result.renamed ? ' A matching name was renamed.' : ''}` : 'Done. Nothing on this device was replaced.'), problem ? 'error' : 'good');
    }

    apply.addEventListener('click', () => {
      const choices = rows.map(r => ({ item: r.item, value: r.select.value }));
      const replacing = choices.filter(c => c.value === 'cloud' && c.item.localExists);
      if (!replacing.length) { run(choices); return; }
      body.innerHTML = '';
      body.append(element('p', 'setting-title', '⚠️ Replace profiles on this device?'));
      body.append(element('p', 'setting-help', `These profiles will be replaced by the cloud copy: ${replacing.map(c => c.item.name).join(', ')}. An Undo copy is kept in Profiles > Backup.`));
      body.append(message);
      const yes = element('button', 'secondary-button small danger', 'Replace and download');
      yes.id = 'cloudReplaceConfirmButton';
      yes.type = 'button';
      yes.addEventListener('click', () => run(choices));
      body.append(yes);
    });
    body.append(message, apply, skipAll);
  }

  async function openCloudChooser(body, pendingOnly, quiet) {
    const Cloud = root.MQCloud;
    body.innerHTML = '';
    body.append(element('p', 'setting-help', 'Checking the cloud…'));
    const result = await Cloud.listRemote();
    if (!result.ok) { hideCloudParent(); if (!quiet) cloudMessage(cloudError(result.error), 'error'); return; }
    const items = pendingOnly ? result.profiles.filter(p => p.kind === 'new' || p.kind === 'update' || p.kind === 'conflict') : result.profiles;
    if (!items.length) { hideCloudParent(); if (!quiet) cloudMessage(pendingOnly ? 'No cloud updates are waiting.' : 'There are no profiles in the cloud yet.', ''); return; }
    showCloudChooser(body, items, pendingOnly ? 'Another device changed these profiles. Choose what to do with each one. Nothing is replaced until you confirm.' : 'Choose profiles to bring to this device. Profiles already here are never replaced without your confirmation, and other profiles on this device are kept.');
  }

  function initCloudControls() {
    const Cloud = root.MQCloud;
    if (!Cloud || !Cloud.setEnabled) return;
    $('cloudToggle').addEventListener('click', () => {
      const result = Cloud.setEnabled(!(Cloud.getStatus().backupOn !== false));
      cloudMessage(result.ok ? '' : 'This browser would not save the setting, so it was not changed.', 'error');
      renderCloudStatus();
    });
    $('cloudShowKeyButton').addEventListener('click', () => askParentForCloud('Parent verification is needed to see the device key. Answer this quick question to continue.', showCloudKey));
    $('cloudConnectButton').addEventListener('click', () => askParentForCloud('Parent verification is needed to use another device key. Answer this quick question to continue.', showCloudConnect));
    $('cloudRestoreButton').addEventListener('click', () => askParentForCloud('Parent verification is needed to download profiles from the cloud. Answer this quick question to continue.', (body) => openCloudChooser(body, false)));
    $('cloudReviewButton').addEventListener('click', () => askParentForCloud('Parent verification is needed to review cloud updates. Answer this quick question to continue.', (body) => openCloudChooser(body, true)));
    $('cloudBannerLater').addEventListener('click', () => { Cloud.declineUpdates(shownUpdates().ids); renderCloudUpdates(); });   // changes nothing on this device
    $('cloudBannerDownload').addEventListener('click', () => {
      if (shownUpdates().mode === 'update') { updateNowFromBanner(); return; }   // no Parent Area, no profile list, no second confirmation
      $('settingsButton').click(); $('cloudReviewButton').click();   // conflicts only: the existing parent-only review
    });
    document.addEventListener('mq:gameend', renderCloudUpdates);
    if (Cloud.onUpdates) Cloud.onUpdates(renderCloudUpdates);
    renderCloudUpdates();
  }

  // Shown when the browser refuses to write to its storage (full, blocked, private mode).
  function settingsMessage(saved) {
    const node = $('settingsMessage');
    node.textContent = saved ? '' : 'This browser would not save your settings, so they will be lost when the page is closed.';
    node.classList.toggle('hidden', saved);
  }

  function profileListMessage(text) {
    const node = $('profileListMessage');
    node.textContent = text;
    node.classList.toggle('hidden', !text);
  }

  // ---------- modal helpers ----------
  function openModal(id) {
    lastFocus = document.activeElement;
    $(id).classList.remove('hidden');
    document.body.classList.add('modal-open');
    const focus = $(id).querySelector('[data-autofocus]');
    if (focus) focus.focus();
  }

  function closeModal(id) {
    if (id === 'bankModal') closeBank();
    if (id === 'settingsModal') { hideCloudParent(); cloudMessage(''); }
    if (id === 'reportModal') closeReport();
    if (id === 'profilesModal') stopSchoolGradeTimer();
    $(id).classList.add('hidden');
    if (!document.querySelector('.modal-backdrop:not(.hidden)')) document.body.classList.remove('modal-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function wireModal(id, openButtonId, closeButtonId) {
    $(openButtonId).addEventListener('click', () => {
      if (id === 'profilesModal') { hideBackupParent(); hideDeleteParent(); profileListMessage(''); renderProfiles(); }
      if (id === 'settingsModal') { settingsMessage(true); renderCloudStatus(); }
      if (id === 'achievementsModal') openAchievements();
      if (id === 'bankModal') openBank();
      if (id === 'reportModal') openReport();
      openModal(id);
    });
    $(closeButtonId).addEventListener('click', () => { if (id === 'profilesModal') hideDeleteParent(); closeModal(id); });
    $(id).addEventListener('click', (event) => { if (event.target === $(id)) closeModal(id); });
  }

  // ---------- profiles window ----------
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function levelText(level, topic) {
    const base = Q.difficultyLabel(level);
    return Q.isGrade(level) && topic && topic !== 'mixed' ? `${base} · ${Q.topicLabel(topic)}` : base;
  }

  function renderProfiles() {
    stopSchoolGradeTimer();
    const list = $('profileList');
    list.innerHTML = '';
    $('storageNote').classList.toggle('hidden', Store.isAvailable());
    const profiles = Store.getProfiles();
    if (!profiles.length) {
      list.append(element('p', 'empty-note', 'No profiles yet. Add one below to save scores and collect stickers.'));
    }
    profiles.forEach(profile => list.append(profileCard(profile)));
    $('addProfileButton').disabled = profiles.length >= Store.MAX_PROFILES;
    refreshBackupButtons();
  }

  // Deleting a profile is parent-only: the same typed parent question as the Screen-time Bank (renderParentChallenge,
  // MQParent), then a final confirmation. Cancelling at either step changes nothing. The Store re-checks the verification.
  let stopDeleteParentTimer = () => {};
  function hideDeleteParent() {
    stopDeleteParentTimer();
    stopDeleteParentTimer = () => {};
    const host = $('deleteParent');
    host.innerHTML = '';
    host.classList.add('hidden');
    if (deleteFlow) { deleteFlow = false; Parent.lock(); }   // one verification per deletion
  }

  function askParentToDelete(profile) {
    hideDeleteParent();
    profileListMessage('');
    Parent.lock();   // always a fresh question, even if the Screen-time Bank was unlocked earlier
    deleteFlow = true;
    const host = $('deleteParent');
    const body = element('div');
    const cancel = element('button', 'secondary-button small', 'Cancel');
    cancel.type = 'button';
    cancel.id = 'deleteCancelButton';
    cancel.addEventListener('click', hideDeleteParent);
    host.append(body, cancel);
    host.classList.remove('hidden');
    stopDeleteParentTimer = renderParentChallenge(body, {
      prefix: 'deleteParent',
      help: `Parent verification is needed to delete ${profile.name}. Answer this quick question to continue.`,
      onUnlocked: () => showDeleteConfirm(body, profile)
    });
  }

  function showDeleteConfirm(body, profile) {
    body.innerHTML = '';
    body.append(element('p', 'setting-title', `⚠️ Delete ${profile.name} permanently?`));
    body.append(element('p', 'setting-help', 'This cannot be undone. Deleting this profile permanently removes:'));
    const list = element('ul', 'setting-help');
    ['Profile data', 'Quiz progress', 'Stickers and achievements', 'Trophies', 'Screen-time rewards and balances']
      .forEach(text => list.append(element('li', '', text)));
    body.append(list);
    const confirm = element('button', 'secondary-button small danger', 'Delete permanently');
    confirm.type = 'button';
    confirm.id = 'deleteConfirmButton';
    confirm.addEventListener('click', () => {
      confirm.disabled = true;
      const result = Store.deleteProfile(profile.id);
      hideDeleteParent();
      if (result.denied) { profileListMessage(result.error); return; }
      if (expandedId === profile.id) expandedId = null;
      api.refreshProfileSelects();
      renderProfiles();
      profileListMessage(result.saved ? '' : 'The profile was deleted, but this browser would not save the change, so it may come back when the page is reloaded.');
    });
    body.append(confirm);
  }

  function profileCard(profile) {
    const card = element('article', 'profile-card');
    const head = element('div', 'profile-head');
    head.append(element('span', 'profile-avatar', Store.profileIcon(profile)));
    const title = element('div', 'profile-title');
    title.append(element('strong', '', profile.name));
    const t = profile.totals;
    const accuracy = t.taps ? `${Math.round((t.correctTaps / t.taps) * 100)}%` : '–';
    const langLabel = Store.profileLanguage(profile) === 'zh-Hant' ? '繁體中文' : 'English';
    title.append(element('span', 'profile-meta',
      `Games ${t.games} · Correct ${t.correct} (${accuracy}) · Best streak ${t.bestStreak} · Stickers ${profile.stickers.length}/${Store.STICKERS.length} · ${langLabel}`));
    head.append(title);

    const actions = element('div', 'profile-actions');
    const details = element('button', 'secondary-button small', expandedId === profile.id ? 'Hide' : 'Details');
    details.type = 'button';
    details.setAttribute('aria-expanded', String(expandedId === profile.id));
    details.addEventListener('click', () => { expandedId = expandedId === profile.id ? null : profile.id; renderProfiles(); });
    const del = element('button', 'secondary-button small danger', 'Delete');
    del.type = 'button';
    del.addEventListener('click', () => askParentToDelete(profile));
    actions.append(details, del);
    head.append(actions);
    card.append(head);

    if (expandedId === profile.id) card.append(profileDetails(profile));
    return card;
  }

  // Sticker book: overall progress, one tab per category (collected / total), and only the selected category's stickers.
  // Counts are calculated from Store.STICKER_CATEGORIES and the profile's saved stickers; selecting a tab changes nothing saved.
  const stickerTab = {};   // profile id -> selected category id (kept while the page is open)
  const iconMode = {};     // profile id -> true while choosing the profile icon from the sticker book (kept while the page is open)
  const pickerTab = {};    // profile id -> selected category while the sticker book is used as a picker (Dot to Dot decorating)

  // opts.onPick (optional): the same book becomes a picker for other screens (Dot to Dot stickers). Only collected stickers are
  // listed and each calls onPick(sticker); the profile icon, its toggle and the saved profile are never touched in this mode.
  function stickerSection(profile, opts) {
    const onPick = opts && opts.onPick;
    const tabState = onPick ? pickerTab : stickerTab;
    const box = element('div', 'sticker-section');
    const draw = (focusTab) => {
      box.innerHTML = '';
      const owned = new Set(profile.stickers);
      const stats = Store.STICKER_CATEGORIES.map(category => ({ category, collected: category.stickers.filter(s => owned.has(s)).length }));
      const selected = stats.find(x => x.category.id === tabState[profile.id]) || stats.find(x => x.collected > 0) || stats[0];
      const total = Store.STICKERS.filter(s => owned.has(s)).length;
      const progress = element('p', 'detail-title sticker-progress', `${total} / ${Store.STICKERS.length} stickers collected`);
      progress.dataset.stickerProgress = '';
      box.append(progress);

      // Icon mode reuses this same sticker book: collected stickers become tappable, everything else is unchanged.
      const picking = onPick ? true : !!iconMode[profile.id];
      const custom = !!profile.icon && owned.has(profile.icon);
      const bar = element('div', 'icon-mode-bar');
      const toggle = element('button', `secondary-button small icon-mode-toggle${picking ? ' selected' : ''}`, picking ? 'Done' : 'Choose profile icon');
      toggle.type = 'button';
      toggle.setAttribute('aria-pressed', String(picking));
      toggle.addEventListener('click', () => { iconMode[profile.id] = !picking; draw(false); });
      bar.append(toggle);
      if (picking) {
        const reset = element('button', `secondary-button small icon-default${custom ? '' : ' selected'}`, `Default icon ${profile.avatar}`);
        reset.type = 'button';
        reset.dataset.icon = '';
        reset.setAttribute('aria-pressed', String(!custom));
        reset.addEventListener('click', () => chooseIcon(''));
        bar.append(reset);
      }
      if (!onPick) box.append(bar);
      const note = element('p', 'setting-help icon-mode-note', picking ? 'Tap a collected sticker to use it as your icon. Stickers you have not collected yet cannot be chosen.' : '');
      if (picking && !onPick) box.append(note);
      const chooseIcon = (icon) => {
        const result = Store.setProfileIcon(profile, icon);
        if (result.error) { note.textContent = result.error; note.className = 'setting-help error icon-mode-note'; return; }
        api.refreshProfileSelects();
        renderProfiles();
      };

      const tabs = element('div', 'sticker-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', 'Sticker categories');
      stats.forEach(({ category, collected }) => {
        const isSelected = category === selected.category;
        const tab = element('button', `sticker-tab${isSelected ? ' selected' : ''}`);
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(isSelected));
        tab.dataset.category = category.id;
        tab.append(element('span', 'sticker-tab-name', `${category.icon} ${category.name}`), element('span', 'sticker-tab-count', `${collected} / ${category.stickers.length}`));
        tab.addEventListener('click', () => { tabState[profile.id] = category.id; draw(true); });
        tabs.append(tab);
      });
      box.append(tabs);

      const book = element('div', 'sticker-book');
      book.setAttribute('role', 'tabpanel');
      if (picking) book.classList.add('icon-mode');
      selected.category.stickers.forEach(sticker => {
        const has = owned.has(sticker);
        if (onPick && !has) return;
        if (picking && has) {
          const isIcon = !onPick && custom && profile.icon === sticker;
          const item = element('button', `sticker selectable${isIcon ? ' is-icon' : ''}`, sticker);
          item.type = 'button';
          item.dataset.sticker = sticker;
          item.setAttribute('aria-pressed', String(isIcon));
          item.setAttribute('aria-label', onPick ? 'Add this sticker to the picture' : isIcon ? 'Current profile icon' : 'Use this sticker as the profile icon');
          item.addEventListener('click', () => (onPick ? onPick(sticker) : chooseIcon(sticker)));
          book.append(item);
          return;
        }
        const item = element('span', `sticker${has ? '' : ' locked'}`, sticker);
        item.setAttribute('aria-label', has ? 'Collected sticker' : 'Sticker not collected yet');
        book.append(item);
      });
      if (onPick && !selected.category.stickers.some(x => owned.has(x))) book.append(element('p', 'setting-help', 'No stickers collected in this group yet.'));
      box.append(book);
      if (focusTab) box.querySelector('.sticker-tab.selected').focus();
    };
    draw(false);
    return box;
  }

  // School grade (the child's real grade, separate from the game difficulty they pick). Changing it is parent-only:
  // the Store refuses without verification, and the parent question appears right here, once per change.
  let stopSchoolGradeTimer = () => {};
  function schoolGradeSection(profile) {
    const box = element('div', 'school-grade');
    box.append(element('p', 'detail-title', 'School grade'));
    const current = profile.schoolGrade;
    const status = element('p', current ? 'setting-help' : 'setting-help error', current
      ? `School grade: Grade ${current}. Practising below this grade earns half the screen time.`
      : 'School grade not set yet (counted as Grade 1, so no reduction). A parent should set it.');
    status.dataset.schoolGradeStatus = current ? String(current) : 'unset';
    const row = element('div', 'backup-actions');
    const select = document.createElement('select');
    select.setAttribute('aria-label', `School grade for ${profile.name}`);
    if (!current) select.append(element('option', '', 'Not set'));
    for (let g = 1; g <= 6; g++) {
      const option = element('option', '', `Grade ${g}`);
      option.value = String(g);
      select.append(option);
    }
    select.value = current ? String(current) : select.options[0].value;
    row.append(select);
    const host = element('div', 'bank-parent');
    host.classList.add('hidden');
    box.append(status, row, host);

    const done = (result) => {
      Parent.lock();   // one verification per change
      renderProfiles();
      if (result.error && !result.denied) profileListMessage(result.error);
      else if (result.saved === false) profileListMessage('The school grade was changed, but this browser would not save it, so it may revert when the page is reloaded.');
    };
    select.addEventListener('change', () => {
      const grade = Number(select.value);
      const result = Store.setSchoolGrade(profile, grade);
      if (!result.denied) { done(result); return; }
      stopSchoolGradeTimer();
      host.classList.remove('hidden');
      stopSchoolGradeTimer = renderParentChallenge(host, {
        prefix: 'schoolGrade',
        help: 'Parent verification is needed to change the school grade. Answer this quick question to continue.',
        onUnlocked: () => done(Store.setSchoolGrade(profile, grade))
      });
      const cancel = element('button', 'secondary-button small', 'Cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', () => renderProfiles());
      host.append(cancel);
    });
    return box;
  }

  function languageSection(profile) {
    const box = element('div', 'school-grade');
    box.append(element('p', 'detail-title', 'Question language'));
    const current = Store.profileLanguage(profile);
    const status = element('p', 'setting-help', current === 'zh-Hant'
      ? 'Questions are shown in Traditional Chinese (繁體中文). Applies when starting your next game.'
      : 'Questions are shown in English. Applies when starting your next game.');
    status.dataset.profileLanguageStatus = current;
    const row = element('div', 'backup-actions');
    const select = document.createElement('select');
    select.setAttribute('aria-label', `Question language for ${profile.name}`);
    [
      { value: 'en', label: 'English' },
      { value: 'zh-Hant', label: '繁體中文 (Traditional Chinese)' }
    ].forEach(item => {
      const option = element('option', '', item.label);
      option.value = item.value;
      select.append(option);
    });
    select.value = current;
    row.append(select);
    box.append(status, row);

    select.addEventListener('change', () => {
      const result = Store.setProfileLanguage(profile, select.value);
      renderProfiles();
      if (result.error) profileListMessage(result.error);
      else if (result.saved === false) profileListMessage('The language was changed, but this browser would not save it, so it may revert when the page is reloaded.');
    });
    return box;
  }

  function profileDetails(profile) {
    const box = element('div', 'profile-details');

    box.append(languageSection(profile));

    box.append(schoolGradeSection(profile));

    box.append(stickerSection(profile));

    // Playzone personal bests: the same saved records the games use (profile.playzone), shown for this profile only.
    box.append(element('p', 'detail-title', 'Playzone records'));
    const pz = profile.playzone || {};
    const records = element('ul', 'detail-list pz-records');
    const reaction = element('li', '', pz.reactionBest ? `⚡ Reaction Battle · best reaction time: ${pz.reactionBest} ms (lower is better)` : '⚡ Reaction Battle · best reaction time: Not played yet');
    reaction.dataset.record = 'reaction';
    const balloon = element('li', '', pz.balloonBest ? `🎈 Balloon Pop · personal best score: ${pz.balloonBest}` : '🎈 Balloon Pop · personal best score: Not played yet');
    balloon.dataset.record = 'balloon';
    records.append(reaction, balloon);
    box.append(records);

    const bests = Object.entries(profile.bests).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (bests.length) {
      box.append(element('p', 'detail-title', 'Best timed scores'));
      const ul = element('ul', 'detail-list');
      bests.forEach(([key, score]) => {
        const [level, topic, seconds] = key.split('|');
        ul.append(element('li', '', `${levelText(level, topic)} · ${seconds}s — ${score}`));
      });
      box.append(ul);
    }

    box.append(element('p', 'detail-title', 'Recent games'));
    if (!profile.history.length) {
      box.append(element('p', 'empty-note', 'No games saved yet.'));
    } else {
      const ul = element('ul', 'detail-list');
      profile.history.slice(0, 5).forEach(h => {
        const when = h.t ? new Date(h.t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
        const acc = h.taps ? `${Math.round((h.correctTaps / h.taps) * 100)}%` : '–';
        const mode = `${h.mode === 'versus' ? '1 vs 1' : 'Solo'}${h.seconds ? ` · ${h.seconds}s` : ''}`;
        ul.append(element('li', '', `${when} · ${levelText(h.level, h.topic)} · ${mode} — ${h.score} correct (${acc})`));
      });
      box.append(ul);
    }
    return box;
  }

  function buildAvatarPicker() {
    const picker = $('avatarPicker');
    picker.innerHTML = '';
    Store.AVATARS.forEach(avatar => {
      const button = element('button', `avatar-button${avatar === chosenAvatar ? ' selected' : ''}`, avatar);
      button.type = 'button';
      button.setAttribute('aria-label', `Choose ${avatar}`);
      button.setAttribute('aria-pressed', String(avatar === chosenAvatar));
      button.addEventListener('click', () => { chosenAvatar = avatar; buildAvatarPicker(); });
      picker.append(button);
    });
  }

  function addProfileFromForm() {
    const input = $('profileName');
    const langSelect = $('profileLanguage');
    const result = Store.addProfile(input.value, chosenAvatar, langSelect ? langSelect.value : 'en');
    const message = $('profileMessage');
    if (result.error) {
      message.textContent = result.error;
      message.classList.add('error');
      return;
    }
    message.textContent = result.saved ? '' : 'The profile was created, but this browser would not save it, so it will be lost when the page closes.';
    message.classList.toggle('error', !result.saved);
    if (result.saved) Store.requestPersistence();
    input.value = '';
    if (langSelect) langSelect.value = 'en';
    expandedId = null;
    api.refreshProfileSelects();
    // Pick the new profile for Player 1 if that player is still a guest.
    const select = $('profile1');
    if (!select.value) {
      select.value = result.profile.id;
      syncDuplicates();
      if (api.onProfileChosen) api.onProfileChosen(1, result.profile);
    }
    renderProfiles();
  }

  // ---------- achievements window ----------
  function trophyCard(t) {
    const card = element('div', `trophy-card ${t.unlocked ? 'unlocked' : 'locked'}`);
    const icon = element('span', 'trophy-icon', t.tier.icon);
    icon.setAttribute('aria-hidden', 'true');
    const bar = element('div', 'trophy-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(t.target));
    bar.setAttribute('aria-valuenow', String(t.value));
    bar.setAttribute('aria-label', t.tier.name);
    const fill = element('span');
    fill.style.width = `${Math.round((t.value / t.target) * 100)}%`;
    bar.append(fill);
    card.append(icon, element('strong', 'trophy-name', t.tier.name), element('span', 'trophy-desc', t.description), bar,
      element('span', 'trophy-progress', `${t.value} / ${t.target}`),
      element('span', 'trophy-state', t.unlocked ? '✓ Unlocked' : '🔒 Locked'));
    return card;
  }

  function renderAchievements() {
    const list = $('achievementsList');
    list.innerHTML = '';
    const profiles = Store.getProfiles();
    $('achievementsProfileRow').classList.toggle('hidden', !profiles.length);
    if (!profiles.length) {
      $('achievementsSummary').textContent = '';
      list.append(element('p', 'empty-note', 'Create a profile to start earning trophies. Guests do not collect them.'));
      return;
    }
    const profile = Store.getProfile($('achievementsProfile').value) || profiles[0];
    const total = Trophies.LEVELS.length * Trophies.TIERS.length + Trophies.BALLOON_TROPHIES.length + Trophies.WHACK_TROPHIES.length + Trophies.STICKER_TROPHIES.length
      + Object.values(Trophies.ARCADE).reduce((sum, g) => sum + g.list.length, 0);
    $('achievementsSummary').textContent = `🏆 ${Trophies.unlockedCount(profile)} / ${total} trophies collected`;
    Trophies.LEVELS.forEach(level => {
      const trophies = Trophies.progressFor(profile, level);
      const section = element('section', 'trophy-level');
      const head = element('div', 'trophy-level-head');
      head.append(element('h3', '', Q.difficultyLabel(level)),
        element('span', 'trophy-level-count', `${trophies.filter(t => t.unlocked).length} / ${trophies.length}`));
      const grid = element('div', 'trophy-grid');
      trophies.forEach(t => grid.append(trophyCard(t)));
      section.append(head, grid);
      list.append(section);
    });
    // Balloon Pop trophies (same page, same cards; kept per profile, so each player has their own)
    const balloon = Trophies.balloonProgress(profile);
    const bs = element('section', 'trophy-level trophy-balloon');
    const bh = element('div', 'trophy-level-head');
    bh.append(element('h3', '', '🎈 Balloon Pop'), element('span', 'trophy-level-count', `${balloon.filter(t => t.unlocked).length} / ${balloon.length}`));
    const bg = element('div', 'trophy-grid');
    balloon.forEach(t => bg.append(trophyCard(t)));
    bs.append(bh, bg);
    list.append(bs);
    Object.keys(Trophies.ARCADE).forEach(key => {
      const won = Trophies.arcadeProgress(profile, key), section = element('section', `trophy-level trophy-${key}`);
      const head = element('div', 'trophy-level-head'), grid = element('div', 'trophy-grid');
      head.append(element('h3', '', Trophies.ARCADE[key].title), element('span', 'trophy-level-count', `${won.filter(t => t.unlocked).length} / ${won.length}`));
      won.forEach(t => grid.append(trophyCard(t)));
      section.append(head, grid);
      list.append(section);
    });
    // Whack-a-Mole trophies (same page, same cards; kept per profile)
    const whack = Trophies.whackProgress(profile);
    const ws = element('section', 'trophy-level trophy-whack');
    const wh = element('div', 'trophy-level-head');
    wh.append(element('h3', '', '🔨 Whack-a-Mole'), element('span', 'trophy-level-count', `${whack.filter(t => t.unlocked).length} / ${whack.length}`));
    const wg = element('div', 'trophy-grid');
    whack.forEach(t => wg.append(trophyCard(t)));
    ws.append(wh, wg);
    list.append(ws);
    // Sticker Collection trophies (same page, same cards; kept per profile)
    const stickers = Trophies.stickerProgress(profile);
    const ss = element('section', 'trophy-level trophy-stickers');
    const sh = element('div', 'trophy-level-head');
    sh.append(element('h3', '', '🎨 Sticker Collection'), element('span', 'trophy-level-count', `${stickers.filter(t => t.unlocked).length} / ${stickers.length}`));
    const sg = element('div', 'trophy-grid');
    stickers.forEach(t => sg.append(trophyCard(t)));
    ss.append(sh, sg);
    list.append(ss);
  }

  // Opens on Player 1's profile when one is chosen, otherwise the first profile.
  function openAchievements() {
    const select = $('achievementsProfile');
    const preferred = api.selectedProfile(1);
    select.innerHTML = '';
    Store.getProfiles().forEach(p => {
      const option = document.createElement('option');
      option.value = p.id;
      option.textContent = `${Store.profileIcon(p)} ${p.name}`;
      select.append(option);
    });
    if (preferred) select.value = preferred.id;
    renderAchievements();
  }

  // ---------- backup and restore ----------
  let pendingImport = null;
  let replaceArmed = false;

  function backupMessage(text, kind) {
    const node = $('backupMessage');
    node.textContent = text;
    node.classList.toggle('error', kind === 'error');
    node.classList.toggle('good', kind === 'good');
  }

  function refreshBackupButtons() {
    const none = Store.getProfiles().length === 0;
    $('exportButton').disabled = none;
    $('copyBackupButton').disabled = none;
    $('undoImportButton').classList.toggle('hidden', !Store.hasBackup());
  }

  function exportFile() {
    const blob = new Blob([Store.exportText()], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `math-quiz-profiles-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    backupMessage('Backup file created. Keep it somewhere safe.', 'good');
  }

  async function copyBackup() {
    const text = Store.exportText();
    try {
      await navigator.clipboard.writeText(text);
      $('exportText').classList.add('hidden');
      backupMessage('Backup text copied. Paste it somewhere safe, e.g. a note.', 'good');
    } catch (error) {
      // Clipboard is not available on plain http:// addresses; show the text to copy by hand.
      const box = $('exportText');
      box.value = text;
      box.classList.remove('hidden');
      box.focus();
      box.select();
      backupMessage('Copy the text above and keep it somewhere safe.', 'good');
    }
  }

  function resetImportPreview() {
    pendingImport = null;
    replaceArmed = false;
    $('importPreview').classList.add('hidden');
    $('importReplaceButton').textContent = 'Replace all profiles';
    hideBackupParent();
  }

  // Importing and Undo are parent-only (the Store refuses without verification). The question appears right here.
  let stopBackupParentTimer = () => {};
  function hideBackupParent() {
    stopBackupParentTimer();
    stopBackupParentTimer = () => {};
    const host = $('backupParent');
    host.innerHTML = '';
    host.classList.add('hidden');
  }

  // Asks the parent question, then runs `action` once and locks again (one verification per import or undo).
  function askParentForBackup(action) {
    hideBackupParent();
    const host = $('backupParent');
    host.classList.remove('hidden');
    stopBackupParentTimer = renderParentChallenge(host, {
      prefix: 'importParent',
      help: 'Parent verification is needed to import or undo a backup. Answer this quick question to continue.',
      onUnlocked: () => {
        hideBackupParent();
        try { action(); } finally { Parent.lock(); }
      }
    });
  }

  function checkImport() {
    resetImportPreview();
    const parsed = Store.parseBackup($('importText').value);
    if (parsed.error) { backupMessage(parsed.error, 'error'); return; }
    pendingImport = parsed;
    const names = parsed.profiles.map(p => `${Store.profileIcon(p)} ${p.name}`).join(', ');
    $('importSummary').textContent = `Found ${parsed.profiles.length} profile${parsed.profiles.length === 1 ? '' : 's'}: ${names}.` +
      (parsed.skipped ? ` ${parsed.skipped} unusable entr${parsed.skipped === 1 ? 'y was' : 'ies were'} ignored.` : '') +
      ' "Add" keeps your current profiles (same-name profiles are renamed). "Replace" swaps everything for the backup.';
    $('importPreview').classList.remove('hidden');
    backupMessage('', '');
  }

  function finishImport(result) {
    resetImportPreview();
    $('importText').value = '';
    $('importPanel').classList.add('hidden');
    $('importToggleButton').setAttribute('aria-expanded', 'false');
    api.refreshProfileSelects();
    expandedId = null;
    renderProfiles();
    const parts = [];
    if (result.added) parts.push(`${result.added} added`);
    if (result.replaced) parts.push(`${result.replaced} updated`);
    if (result.renamed) parts.push(`${result.renamed} renamed to avoid a duplicate name`);
    if (result.skipped) parts.push(`${result.skipped} skipped (limit is ${Store.MAX_PROFILES} profiles)`);
    let text = `Import finished: ${parts.join(', ') || 'nothing changed'}.`;
    backupMessage(text, 'good');
    Store.requestPersistence();
    refreshBackupButtons();
  }

  function runImport(mode) {
    if (!pendingImport) return;
    if (mode === 'replace' && !replaceArmed) {
      replaceArmed = true;
      $('importReplaceButton').textContent = 'Tap again to replace everything';
      return;
    }
    const result = Store.applyBackup(pendingImport, mode);
    if (result.denied) { askParentForBackup(() => runImport(mode)); return; }
    if (!result.imported) {
      // Nothing was changed. Keep the pasted backup and preview so the parent can try again.
      replaceArmed = false;
      $('importReplaceButton').textContent = 'Replace all profiles';
      backupMessage(result.error || 'The import failed and nothing was changed.', 'error');
      refreshBackupButtons();
      return;
    }
    finishImport(result);
  }

  function initBackup() {
    $('exportButton').addEventListener('click', exportFile);
    $('copyBackupButton').addEventListener('click', copyBackup);
    $('importToggleButton').addEventListener('click', () => {
      const panel = $('importPanel');
      const open = panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !open);
      $('importToggleButton').setAttribute('aria-expanded', String(open));
      resetImportPreview();
      if (open) $('importText').focus();
    });
    $('chooseFileButton').addEventListener('click', () => $('importFile').click());
    $('importFile').addEventListener('change', async () => {
      const file = $('importFile').files && $('importFile').files[0];
      if (!file) return;
      if (file.size > 1000000) { backupMessage('That file is too large to be a profile backup.', 'error'); return; }
      try { $('importText').value = await file.text(); } catch (error) { backupMessage('That file could not be read.', 'error'); return; }
      $('importFile').value = '';
      checkImport();
    });
    $('importText').addEventListener('input', resetImportPreview);
    $('checkImportButton').addEventListener('click', checkImport);
    $('importMergeButton').addEventListener('click', () => runImport('merge'));
    $('importReplaceButton').addEventListener('click', () => runImport('replace'));
    const undoImport = () => {
      const result = Store.restoreBackup();
      if (result.denied) { askParentForBackup(undoImport); return; }
      if (result.restored) {
        api.refreshProfileSelects();
        expandedId = null;
        renderProfiles();
        backupMessage('The last import was undone.', 'good');
      } else {
        backupMessage(result.kept ? result.error : 'Could not undo the import.', 'error');
      }
      refreshBackupButtons();
    };
    $('undoImportButton').addEventListener('click', undoImport);
  }

  // ---------- screen-time bank ----------
  let bankId = null;

  function bankNotice(text, kind) {
    const node = $('bankNotice');
    node.textContent = text || '';
    node.classList.toggle('hidden', !text);
    node.classList.toggle('error', kind === 'error');
    node.classList.toggle('good', kind === 'good');
  }

  const shortDate = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');

  function refreshBankSelect() {
    const select = $('bankProfile');
    select.innerHTML = '';
    Store.getProfiles().forEach(p => {
      const option = element('option', '', `${Store.profileIcon(p)} ${p.name}`);
      option.value = p.id;
      select.append(option);
    });
    if (!Store.getProfile(bankId)) {
      const first = api.selectedProfile(1) || Store.getProfiles()[0];
      bankId = first ? first.id : null;
    }
    if (bankId) select.value = bankId;
    $('bankPickerRow').classList.toggle('hidden', !Store.getProfiles().length);
  }

  function rewardExplanation(cfg) {
    return `How it works: play Grade 1–6 questions as a saved profile. Once at least ${cfg.minBatch} questions in one grade are finished, ` +
      `the game looks at the answers that were right on the first try. With at least ${cfg.minAccuracy}% right, each one earns ${cfg.base} minutes, ` +
      'times a bonus for accuracy (90%, 95% and 100% earn more) and a bonus for higher grades, rounded down to whole minutes. ' +
      'Trying again after a wrong answer does not count. Below the minimum, no minutes are earned and the batch starts again. Age 2–6 levels do not earn minutes.';
  }

  function historyList(title, rows, emptyText) {
    const wrap = element('div', 'bank-history');
    wrap.append(element('p', 'detail-title', title));
    if (!rows.length) { wrap.append(element('p', 'empty-note', emptyText)); return wrap; }
    const ul = element('ul', 'detail-list');
    rows.forEach(text => ul.append(element('li', '', text)));
    wrap.append(ul);
    return wrap;
  }

  // ---------- parent verification (child-resistant, see parent.js) ----------
  let stopParentTimer = () => {};

  function stopCooldownTimer() {
    stopParentTimer();
    stopParentTimer = () => {};
  }

  // Parent controls (Parent settings) are only visible while unlocked.
  function syncParentControls() {
    $('bankSettings').classList.toggle('hidden', !Parent.isUnlocked());
  }

  function closeBank() {
    stopCooldownTimer();
    Parent.lock();
    if (api.adjustReset) api.adjustReset();   // the by-hand adjustment (bank-adjust.js) locks again too
  }

  // Called when a parent-only action is refused because the bank is locked.
  function parentDenied() {
    Parent.lock();
    renderBank();
    syncParentControls();
    bankNotice('Parent verification is needed first.', 'error');
  }

  // Fills `host` with one typed parent question. `prefix` keeps the element ids of two boxes apart. It redraws itself
  // (new question) after a wrong answer and when a cooldown ends, and calls opts.onUnlocked() on success.
  // Returns a function that stops its cooldown timer.
  function renderParentChallenge(host, opts) {
    const Parent = opts.parent || root.MQParent;   // default: the normal parent check
    let timer = null;
    let notice = '';
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    const draw = (focusAnswer) => {
      stop();
      host.innerHTML = '';
      host.append(element('p', 'setting-title', '🔒 Parent area'));
      host.append(element('p', 'setting-help', opts.help));
      const question = element('p', 'parent-challenge', Parent.current().text);
      question.id = `${opts.prefix}Challenge`;
      host.append(question);
      const row = element('div', 'backup-actions');
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `${opts.prefix}Answer`;
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('autocorrect', 'off');
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('enterkeyhint', 'done');
      input.setAttribute('aria-label', 'Your answer');
      const button = element('button', 'primary-button compact', 'Unlock');
      button.type = 'button';
      row.append(input, button);
      host.append(row);
      const message = element('p', 'setting-help error hidden');
      message.id = `${opts.prefix}Message`;
      message.setAttribute('role', 'alert');
      host.append(message);
      const show = (text) => { message.textContent = text; message.classList.toggle('hidden', !text); };

      const showCooldown = () => {
        const left = Parent.cooldownRemaining();
        input.disabled = button.disabled = left > 0;
        if (left > 0) show(`Too many wrong answers. Please wait ${left} second${left === 1 ? '' : 's'}.`);
        return left;
      };
      const submit = () => {
        const result = Parent.submit(input.value);
        if (result.ok) { stop(); opts.onUnlocked(); return; }
        if (result.reason === 'invalid') { show(opts.invalidText || 'Type both answers separated by a comma, such as 2, -1/2.'); return; }
        if (opts.onWrong) opts.onWrong();
        notice = result.reason === 'cooldown'
          ? ''
          : `Not correct. Here is a new question. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left.`;
        draw(true);
      };
      button.addEventListener('click', submit);
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });

      if (showCooldown() > 0) {
        timer = setInterval(() => {
          if (showCooldown() > 0) return;
          stop();
          notice = '';
          draw(false);
        }, 250);
      } else if (notice) {
        show(notice);
      }
      notice = '';
      if (focusAnswer && !input.disabled) input.focus();
    };
    draw(false);
    return stop;
  }

  function parentLockBox() {
    stopCooldownTimer();
    const box = element('div', 'bank-parent bank-lock');
    stopParentTimer = renderParentChallenge(box, {
      prefix: 'parent',
      help: 'Redeeming minutes and changing reward settings are for parents. Answer this quick question to unlock. Everything above and below can still be viewed.',
      onWrong: () => bankNotice('', ''),
      onUnlocked: () => {
        renderBank();
        renderBankSettings();
        syncParentControls();
        bankNotice('Parent controls unlocked.', 'good');
      }
    });
    return box;
  }

  // Parent-only area: minutes are redeemed by hand (two taps, like deleting a profile).
  function parentRedeemBox(profile, balance) {
    const box = element('div', 'bank-parent');
    box.append(element('p', 'setting-title', '👪 Parent: redeem minutes'));
    box.append(element('p', 'setting-help', 'Minutes are only tracked here. This game cannot limit screen time on a device, so redeem minutes when your child uses them.'));
    const row = element('div', 'backup-actions');
    const input = document.createElement('input');
    input.type = 'number';
    input.id = 'redeemMinutes';
    input.min = '1';
    input.max = String(Math.max(0, balance));
    input.step = '1';
    input.setAttribute('inputmode', 'numeric');
    input.setAttribute('aria-label', 'Minutes to redeem');
    const button = element('button', 'secondary-button small danger', 'Redeem');
    button.type = 'button';
    let armed = 0;
    input.addEventListener('input', () => { armed = 0; button.textContent = 'Redeem'; });
    button.addEventListener('click', () => {
      const minutes = input.value.trim() === '' ? NaN : Number(input.value);
      const problem = Store.checkRedeem(profile, minutes);
      if (problem) { armed = 0; button.textContent = 'Redeem'; bankNotice(problem, 'error'); return; }
      if (armed !== minutes) { armed = minutes; button.textContent = `Tap again to redeem ${minutes} min`; bankNotice('', ''); return; }
      const result = Store.redeem(profile, minutes);
      if (result.denied) { parentDenied(); return; }
      renderBank();
      if (result.saved === false) bankNotice('Redeemed, but this browser would not save the change, so it may come back when the page is reloaded.', 'error');
      else bankNotice(`${minutes} minute${minutes === 1 ? '' : 's'} redeemed.`, 'good');
    });
    row.append(input, button);
    box.append(row);
    return box;
  }

  function renderBank() {
    const body = $('bankBody');
    body.innerHTML = '';
    const profile = Store.getProfile(bankId);
    if (!profile) {
      body.append(element('p', 'empty-note', 'Add a profile first (👤 Profiles). Only saved profiles earn screen time, and only in Grade 1–6.'));
      return;
    }
    const r = profile.rewards;
    const cfg = Store.getRewardConfig();
    const balance = Store.rewardBalance(profile);

    const stats = element('div', 'bank-stats report-stats');
    [['Available now', `${balance} min`, 'available']].forEach(([label, value, kind]) => {
      const cell = element('div', `bank-stat ${kind}`);
      cell.append(element('span', 'bank-stat-label', label), element('strong', 'bank-stat-value', value));
      stats.append(cell);
    });
    body.append(stats);

    body.append(element('p', 'setting-title', 'Progress to the next reward'));
    const progress = Store.rewardProgress(profile);
    if (!progress.length) body.append(element('p', 'setting-help', `Finish ${cfg.minBatch} questions in Grade 1–6 to complete a reward batch.`));
    progress.forEach(p => {
      const row = element('div', 'bank-progress');
      const done = Math.min(p.completed, cfg.minBatch);
      row.append(element('span', '', `Grade ${p.grade}: ${done} of ${cfg.minBatch} questions · ${p.correct} right first time`));
      const bar = document.createElement('progress');
      bar.max = cfg.minBatch;
      bar.value = done;
      bar.setAttribute('aria-label', `Grade ${p.grade} progress`);
      row.append(bar);
      body.append(row);
    });

    body.append(Parent.isUnlocked() ? parentRedeemBox(profile, balance) : parentLockBox());
    body.append(historyList('Recent rewards', r.earnTx.slice(0, 5).map(t =>
      `${shortDate(t.t)} · Grade ${t.grade} · ${t.correct}/${t.completed} right (${Store.rewardPercent(t.correct, t.completed)}%) — +${t.minutes} min`), 'No rewards yet.'));
    body.append(historyList('Recent redemptions', r.redeemTx.slice(0, 5).map(t =>
      `${shortDate(t.t)} — ${t.minutes} min used`), 'Nothing redeemed yet.'));
    body.append(historyList('Manual adjustments (parent)', r.adjustTx.slice(0, 20).map(t =>
      `${new Date(t.t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${profile.name} · ` +
      `${t.minutes > 0 ? `+${t.minutes} min added` : `${-t.minutes} min deducted`} · Manual adjustment (balance ${t.before} → ${t.after} min)`), 'No manual adjustments yet.'));
    body.append(element('p', 'setting-help', rewardExplanation(cfg)));
  }

  function bankSettingsMessage(text, kind) {
    const node = $('bankSettingsMessage');
    node.textContent = text || '';
    node.classList.toggle('hidden', !text);
    node.classList.toggle('error', kind === 'error');
    node.classList.toggle('good', kind === 'good');
  }

  // Parent settings: every reward number can be changed here (defaults live in store.js).
  function renderBankSettings() {
    const cfg = Store.getRewardConfig();
    const box = $('bankSettingsBody');
    box.innerHTML = '';
    const grid = element('div', 'bank-grid');
    const inputs = [];
    const add = (label, value, min, max, step) => {
      const wrap = element('label', 'bank-field', label);
      const input = document.createElement('input');
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      input.setAttribute('inputmode', 'decimal');
      wrap.append(input);
      grid.append(wrap);
      inputs.push(input);
    };
    add('Minutes per correct answer', cfg.base, 0, 60, 0.01);
    add('Minimum correct (%)', cfg.minAccuracy, 0, 100, 1);
    add('Questions per batch', cfg.minBatch, 1, 500, 1);
    Store.REWARD_TIER_MINS.forEach((min, i) => add(`Bonus at ${min}%+ right`, cfg.accuracy[i], 0, 10, 0.1));
    cfg.grades.forEach((g, i) => add(`Grade ${i + 1} bonus`, g, 0, 10, 0.1));
    box.append(grid);
    const actions = element('div', 'backup-actions');
    const save = element('button', 'primary-button compact', 'Save settings');
    save.type = 'button';
    const reset = element('button', 'secondary-button small', 'Reset to defaults');
    reset.type = 'button';
    save.addEventListener('click', () => {
      const v = inputs.map(input => (input.value.trim() === '' ? NaN : Number(input.value)));
      if (v.some(n => !Number.isFinite(n))) { bankSettingsMessage('Please fill in every box with a number.', 'error'); return; }
      const result = Store.setRewardConfig({ base: v[0], minAccuracy: v[1], minBatch: v[2], accuracy: v.slice(3, 7), grades: v.slice(7, 13) });
      if (result.denied) { parentDenied(); return; }
      renderBankSettings();
      renderBank();
      if (result.saved === false) bankSettingsMessage('Applied, but this browser would not save the settings, so they will be lost when the page closes.', 'error');
      else bankSettingsMessage('Settings saved. Values outside the allowed range were put back to their defaults.', 'good');
    });
    reset.addEventListener('click', () => {
      const result = Store.resetRewardConfig();
      if (result.denied) { parentDenied(); return; }
      renderBankSettings();
      renderBank();
      if (result.saved === false) bankSettingsMessage('Could not reset: this browser would not save the change, so your settings were kept as they were.', 'error');
      else bankSettingsMessage('Reward settings are back to the defaults.', 'good');
    });
    actions.append(save, reset);
    box.append(actions);
  }

  function openBank() {
    closeBank(); // always start locked, with a fresh question
    bankNotice('', '');
    bankSettingsMessage('', '');
    refreshBankSelect();
    renderBank();
    renderBankSettings();
    syncParentControls();
    if (api.adjustReset) api.adjustReset();   // now that the profile is known, show the closed parent-adjust entry
  }

  function initBank() {
    $('bankProfile').addEventListener('change', () => {
      bankId = $('bankProfile').value || null;
      bankNotice('', '');
      if (api.adjustReset) api.adjustReset();   // a different profile: the adjustment must be unlocked again
      renderBank();
    });
  }

  // ---------- parent progress report (see report.js) ----------
  // Opens locked every time. The report and the CSV export need a parent verification; closing locks again.
  let reportId = null;
  let stopReportTimer = () => {};

  function closeReport() {
    stopReportTimer();
    stopReportTimer = () => {};
    Parent.lock();
  }

  function reportMessage(text, kind) {
    const node = $('reportMessage');
    node.textContent = text || '';
    node.classList.toggle('hidden', !text);
    node.classList.toggle('error', kind === 'error');
    node.classList.toggle('good', kind === 'good');
  }

  const accuracyText = (a) => (a === null ? 'no answers yet' : `${a}%`);
  const durationText = (seconds) => {
    if (seconds === null) return 'Not recorded';
    if (seconds < 60) return `${seconds} sec`;
    const minutes = Math.round(seconds / 60);
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  };
  const statBox = (label, value) => {
    const box = element('div', 'bank-stat');
    box.append(element('span', 'bank-stat-label', label), element('span', 'bank-stat-value', value));
    return box;
  };

  // A titled list; rows are { text, accuracy } and show a bar when there is an accuracy.
  function reportList(title, rows, emptyText) {
    const wrap = element('div', 'report-section');
    wrap.append(element('p', 'detail-title', title));
    if (!rows.length) { wrap.append(element('p', 'empty-note', emptyText)); return wrap; }
    const ul = element('ul', 'report-list');
    rows.forEach(row => {
      const li = element('li', '', row.text);
      if (row.accuracy !== null && row.accuracy !== undefined) {
        const bar = document.createElement('progress');
        bar.max = 100;
        bar.value = row.accuracy;
        bar.setAttribute('aria-label', `${row.accuracy}% correct`);
        li.append(bar);
      }
      ul.append(li);
    });
    wrap.append(ul);
    return wrap;
  }

  const countText = (r) => `${r.games} ${r.games === 1 ? 'game' : 'games'} · ${r.correct} of ${r.answers} correct (${accuracyText(r.accuracy)})`;
  const reportDate = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Date not saved');

  // Learning Insights: strong topics, topics needing improvement, revision suggestions and the recent trend, from the
  // first answer to each recent Grade 1-6 question. A topic is only rated once it has enough questions.
  function renderLearning(body, learning) {
    body.append(element('p', 'setting-title', 'Learning insights'));
    if (!learning || !learning.hasData) {
      body.append(element('p', 'empty-note', 'No Grade 1–6 questions have been tracked yet. Insights appear after some practice.'));
      return;
    }
    body.append(element('p', 'setting-help', `Based on the first answer to each of the last ${learning.answers} tracked questions (Grade 1–6). A topic is only rated after ${learning.minSample} questions, so a few mistakes never label it weak.`));
    body.append(element('p', 'setting-title', `First-try accuracy: ${learning.accuracy}% (${learning.firstCorrect} of ${learning.answers})`));
    if (learning.trend) {
      const t = learning.trend;
      const word = t.direction === 'up' ? 'Improving' : t.direction === 'down' ? 'Lower recently' : 'Steady';
      body.append(element('p', 'setting-help', `${word}: ${t.recent}% in the latest ${t.recentAnswers} questions, ${t.earlier}% before that.`));
    }
    const line = (t) => `${t.label}: ${t.accuracy}% first try · ${t.answers} questions`;
    const withMisses = (t) => `${line(t)} · ${t.misses} wrong first ${t.misses === 1 ? 'answer' : 'answers'} (${t.recentMisses} of the latest ${t.recentAnswers})`;
    body.append(reportList('Strong topics', learning.strong.map(t => ({ text: line(t), accuracy: t.accuracy })), 'None yet. A topic is strong at 90% or more first try, after at least 10 questions.'));
    body.append(reportList('Needs improvement', learning.needsWork.map(t => ({ text: withMisses(t), accuracy: t.accuracy })), 'No topic is clearly weak right now.'));
    body.append(reportList('Suggested for revision', learning.revise.map(t => ({ text: `${withMisses(t)}${t.reason === 'developing' ? ' · still developing' : ''}`, accuracy: t.accuracy })), 'Nothing to revise yet. Keep practising.'));
    if (learning.insufficient.length) {
      body.append(reportList('Not enough questions yet', learning.insufficient.map(t => ({ text: `${t.label}: ${t.answers} ${t.answers === 1 ? 'question' : 'questions'} so far (${t.needed} more to rate)` })), ''));
    }
  }

  function renderReportBody(report, profile) {
    const body = $('reportBody');
    body.innerHTML = '';
    report.notes.forEach(note => body.append(element('p', 'setting-help', note)));
    const stats = element('div', 'bank-stats report-stats');
    stats.append(
      statBox('Games played', String(report.totals.games)),
      statBox('Correct answers', report.totals.answers ? `${report.totals.correct} of ${report.totals.answers}` : report.state === 'none' ? '0' : 'Not available'),
      statBox('Accuracy', report.totals.accuracy === null ? '–' : `${report.totals.accuracy}%`),
      statBox('Play time', report.state === 'none' ? '0 min' : durationText(report.time.seconds))
    );
    body.append(stats);
    body.append(element('p', 'setting-help', 'Answers count every tap, including second tries in Solo games. Accuracy = correct ÷ answers given.'));
    if (profile && profile.rewards) {
      body.append(element('p', 'setting-title', 'Screen time rewards'));
      const rewardStats = element('div', 'bank-stats report-stats');
      [['Earned in total', `+${profile.rewards.earned} min`, 'earned'], ['Redeemed', `−${profile.rewards.redeemed} min`, 'redeemed']].forEach(([label, value, kind]) => {
        const cell = element('div', `bank-stat ${kind}`);
        cell.append(element('span', 'bank-stat-label', label), element('strong', 'bank-stat-value', value));
        rewardStats.append(cell);
      });
      body.append(rewardStats);
    }
    renderLearning(body, report.learning);
    if (report.state !== 'detailed') return;
    if (report.trend) {
      const t = report.trend;
      const word = t.direction === 'up' ? 'Improving' : t.direction === 'down' ? 'Lower recently' : 'Steady';
      body.append(element('p', 'setting-title', `${word}: ${t.recent}% in the latest ${t.recentGames} games, ${t.earlier}% before that`));
    }
    body.append(reportList('By level', report.byLevel.map(r => ({ text: `${r.label}: ${countText(r)}`, accuracy: r.accuracy })), 'No games yet.'));
    body.append(reportList('By topic (Grade 1–6)', report.byTopic.map(r => ({ text: `${r.label}: ${countText(r)}`, accuracy: r.accuracy })), 'No Grade 1–6 games saved yet.'));
    body.append(reportList('Progress over time (by day, oldest first)', report.byDay.map(r => ({ text: `${reportDate(new Date(`${r.day}T12:00:00`).getTime())}: ${countText(r)}`, accuracy: r.accuracy })), 'No saved dates for these games.'));
    body.append(reportList('Recent games', report.recent.map(g => ({
      text: `${reportDate(g.t)} · ${g.levelLabel}${g.topic ? ` · ${g.topic}` : ''} · ${g.mode} — ${g.correct} of ${g.answers} correct (${accuracyText(g.accuracy)})${g.played === null ? '' : ` · ${durationText(g.played)}`}`,
      accuracy: g.accuracy
    })), 'No games yet.'));
  }

  function renderReport() {
    const lock = $('reportLock');
    const content = $('reportContent');
    stopReportTimer();
    stopReportTimer = () => {};
    if (!Parent.isUnlocked()) {
      content.classList.add('hidden');
      $('reportBody').innerHTML = '';
      lock.classList.remove('hidden');
      lock.className = 'bank-parent bank-lock';
      stopReportTimer = renderParentChallenge(lock, {
        prefix: 'report',
        help: 'Progress reports are for parents. Answer this quick question to view them.',
        onUnlocked: renderReport
      });
      return;
    }
    lock.innerHTML = '';
    lock.className = 'hidden';
    content.classList.remove('hidden');
    const profiles = Store.getProfiles();
    const select = $('reportProfile');
    select.innerHTML = '';
    profiles.forEach(p => { const o = element('option', '', `${Store.profileIcon(p)} ${p.name}`); o.value = p.id; select.append(o); });
    if (!Store.getProfile(reportId)) reportId = profiles.length ? profiles[0].id : null;
    select.value = reportId || '';
    $('reportProfile').parentNode.classList.toggle('hidden', !profiles.length);
    $('reportExportButton').disabled = !reportId;
    const profile = Store.getProfile(reportId);
    if (!profile) {
      $('reportBody').innerHTML = '';
      $('reportBody').append(element('p', 'empty-note', 'No saved profiles yet. Add one in Profiles. Guest games are not saved, so they have no report.'));
      return;
    }
    const report = Report.build(profile);
    if (report.denied) { renderReport(); return; }
    renderReportBody(report, profile);
  }

  function openReport() {
    closeReport(); // always start locked, with a fresh question
    reportMessage('', '');
    renderReport();
  }

  function exportReportCsv() {
    const profile = Store.getProfile(reportId);
    if (!profile) return;
    const csv = Report.toCsv(profile);
    if (csv.denied) { Parent.lock(); renderReport(); return; }
    // The byte-order mark makes Excel read accents and emoji correctly.
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = Report.filename(profile);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    reportMessage('CSV file created. It stays on this device; nothing was sent anywhere.', 'good');
  }

  function initReport() {
    $('reportProfile').addEventListener('change', () => {
      reportId = $('reportProfile').value || null;
      reportMessage('', '');
      renderReport();
    });
    $('reportExportButton').addEventListener('click', exportReportCsv);
  }

  function init() {
    applySettings();
    renderCloudStatus();
    if (root.MQCloud && root.MQCloud.onStatus) root.MQCloud.onStatus(renderCloudStatus);
    initCloudControls();
    initBackup();
    initBank();
    wireModal('settingsModal', 'settingsButton', 'settingsClose');
    wireModal('profilesModal', 'profilesButton', 'profilesClose');
    wireModal('achievementsModal', 'achievementsButton', 'achievementsClose');
    wireModal('bankModal', 'bankButton', 'bankClose');
    wireModal('reportModal', 'reportButton', 'reportClose');
    initReport();
    $('achievementsProfile').addEventListener('change', renderAchievements);

    document.querySelectorAll('.seg-button').forEach(button => {
      button.addEventListener('click', () => {
        const result = Store.setSetting(button.dataset.setting, button.dataset.value);
        applySettings();
        settingsMessage(result.saved !== false);
      });
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const open = document.querySelector('.modal-backdrop:not(.hidden)');
      if (open) closeModal(open.id);
    });

    [1, 2].forEach(n => {
      $('profile' + n).addEventListener('change', () => {
        syncDuplicates();
        if (api.onProfileChosen) api.onProfileChosen(n, api.selectedProfile(n));
      });
    });

    buildAvatarPicker();
    $('addProfileButton').addEventListener('click', addProfileFromForm);
    $('profileName').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); addProfileFromForm(); } });
    api.refreshProfileSelects();
  }

  root.MQMenus = api;
  api.init = init;
  api.renderParentChallenge = renderParentChallenge;   // bank-adjust.js reuses the same parent question
  api.bankProfile = () => Store.getProfile(bankId);    // the profile shown in the Screen-time window
  api.refreshBank = () => renderBank();
})(window);
