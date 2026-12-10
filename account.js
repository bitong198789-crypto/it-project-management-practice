(() => {
  const prefix = 'it-pm-practice:v1:';

  function read(key) {
    try { return JSON.parse(localStorage.getItem(prefix + key)); }
    catch { return null; }
  }

  function write(key, value) {
    try { localStorage.setItem(prefix + key, JSON.stringify(value)); return true; }
    catch { return false; }
  }

  async function request(path = '', method = 'GET', body) {
    if (document.documentElement.hasAttribute('data-guest-only') || location.protocol === 'file:') throw new Error('邮箱同步需要从在线站点或本地服务打开。');
    let response;
    try {
      response = await fetch(`/api/account${path}`, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch { throw new Error('连接失败，请检查网络后重试。'); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw Object.assign(new Error(result.error || '账号服务暂不可用，请稍后再试。'), {
        status: response.status, snapshot: result,
      });
    }
    return result;
  }

  const empty = PRACTICE.emptyState;
  const guestState = () => read('guest') ?? empty();
  let state = guestState();
  let account = null;
  let timer;
  let saving = false;
  let pending = false;
  let statusListener = () => {};

  function announce(status) { statusListener(status); }

  function cache() {
    if (account) return write(`cache:${account.email}`, {state, pending, version: account.version});
    return write('guest', state);
  }

  function setState(next) {
    state = next;
    if (!account) {
      if (!cache()) announce('浏览器存储不可用，刷新会丢失游客进度');
      return;
    }
    pending = true;
    const cached = cache();
    announce(cached ? '正在保存到账号…' : '设备存储不可用，正在同步到账号…');
    clearTimeout(timer);
    timer = setTimeout(save, 650);
  }

  async function save() {
    if (!account || saving || !pending) return;
    const current = account;
    saving = true;
    let retry = false;
    try {
      for (let attempt = 0; attempt < 4 && pending; attempt++) {
        const sent = state;
        let result;
        try { result = await request('/progress', 'PUT', {state: sent, version: current.version}); }
        catch (error) {
          if (error.status !== 409 || !Number.isInteger(error.snapshot.version)) throw error;
          result = error.snapshot;
          retry = true;
        }
        if (current !== account) return;
        current.version = result.version;
        pending = retry || state !== sent;
        if (retry) state = PRACTICE.mergeStates(result.state, state);
        retry = false;
        cache();
      }
      announce(pending ? '本机进度待同步，联网后可重试' : '进度已同步到账号');
    } catch (error) {
      if (current === account) {
        const cached = cache();
        announce(error.status === 401 ? '登录已过期，请重新登录以同步'
          : cached ? '同步未完成，本机已保留进度' : '同步未完成，请保留此页面并重试');
      }
    } finally { saving = false; }
  }

  function useAccount(snapshot) {
    const stored = read(`cache:${snapshot.email}`);
    account = {email: snapshot.email, version: snapshot.version};
    pending = Boolean(stored?.pending);
    state = pending ? PRACTICE.mergeStates(snapshot.state, stored.state) : (snapshot.state ?? empty());
    cache();
    announce(pending ? '本机进度待同步' : '进度已同步到账号');
    if (pending) void save();
  }

  async function refresh() {
    if (saving) return false;
    if (pending) { await save(); return false; }
    const current = account;
    const before = state;
    try {
      const snapshot = await request();
      if (account !== current || (current && state !== before)) return false;
      if (account?.email === snapshot.email && account.version === snapshot.version) return false;
      useAccount(snapshot);
      return true;
    } catch (error) {
      if (account && error.status === 401) announce('登录已过期，请重新登录以同步');
      return false;
    }
  }

  async function logout() {
    clearTimeout(timer);
    await save();
    try { await request('/logout', 'POST', {}); }
    catch (error) { if (error.status !== 401) throw error; }
    account = null;
    pending = false;
    state = guestState();
    announce('游客进度保存在当前浏览器');
  }

  function needsImport(email) {
    const guest = guestState();
    return !read(`import:${email}`) && (Object.keys(guest.rounds).length || Object.keys(guest.marks).length);
  }

  function completeImport(snapshot, decision) {
    useAccount(snapshot);
    if (decision === 'merge') setState(PRACTICE.mergeStates(state, guestState(), true));
    write(`import:${snapshot.email}`, true);
  }

  globalThis.PRACTICE_ACCOUNT = {
    get state() { return state; },
    get email() { return account?.email ?? null; },
    onStatus(listener) { statusListener = listener; },
    setState, refresh, save, logout, needsImport, completeImport, useAccount,
    sendCode(email) { return request('/code', 'POST', {email}); },
    verify(email, code) { return request('/verify', 'POST', {email, code}); },
  };
})();
