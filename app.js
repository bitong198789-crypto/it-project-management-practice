(() => {
  const main = document.getElementById('main');
  const bank = globalThis.PRACTICE_BANK;
  if (!bank?.questions?.length) {
    main.textContent = '题库加载失败，请刷新页面。';
    return;
  }

  const quiz = PRACTICE;
  const account = PRACTICE_ACCOUNT;
  const {chapters, questions} = bank;
  const types = [...new Set(questions.map(question => question.type))];
  const byId = new Map(questions.map(question => [question.id, question]));
  const byChapter = new Map(chapters.map(chapter => [String(chapter.id), chapter]));
  const modal = document.getElementById('modal');
  const accountButton = document.getElementById('account-button');
  const storageStatus = document.getElementById('storage-status');
  const notice = document.getElementById('notice');
  const marks = {mastered: '掌握', unsure: '不熟', wrong: '做错'};
  const modes = {chapter: '按章节练', type: '按题型练', random: '全库随机', review: '待复习'};
  const numberFormat = new Intl.NumberFormat('zh-CN');
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'});
  let page = 'setup';
  let mode = 'chapter';
  let typeKey = types[0];
  let selectedCount = null;
  let roundId = null;
  let filter = 'all';
  let toastTimer;
  let lastBlank = null;
  let importSnapshot = null;

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char]));
  const count = value => numberFormat.format(value);
  const reviewItems = () => quiz.pool(questions, 'review', '', account.state.marks);
  const roundNow = () => account.state.rounds[roundId];
  const selectedKey = () => mode === 'type' ? typeKey : '';
  const currentPool = () => quiz.pool(questions, mode, selectedKey(), account.state.marks);
  const history = () => Object.values(account.state.rounds).sort((a, b) => b.createdAt - a.createdAt);
  const withSource = question => question.source ? `<div class="source">题源 ${escape(question.source)}</div>` : '';

  function formatEmphasis(value) {
    return escape(value).replace(/\*\*([^*\r\n]+)\*\*/g, '<strong>$1</strong>');
  }

  function textBlocks(value, format = formatEmphasis) {
    const lines = (Array.isArray(value) ? value.join('\n') : String(value ?? '')).split(/\r?\n/);
    const groups = [];
    for (const line of lines) {
      const table = /^\s*\|.*\|\s*$/.test(line);
      if (groups.at(-1)?.table !== table) groups.push({table, lines: []});
      groups.at(-1).lines.push(line);
    }
    return groups.map(group => {
      if (!group.table) return `<div class="formatted">${format(group.lines.join('\n').trim())}</div>`;
      const rows = group.lines.map(line => line.trim().slice(1, -1).split('|').map(cell => cell.trim()));
      const separated = rows[1]?.every(cell => /^:?-{2,}:?$/.test(cell));
      const row = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${format(cell)}</${tag}>`).join('')}</tr>`;
      return `<div class="table-scroll"><table>${separated ? `<thead>${row(rows[0], 'th')}</thead>` : ''}<tbody>${rows.slice(separated ? 2 : 0).map(cells => row(cells, 'td')).join('')}</tbody></table></div>`;
    }).join('');
  }

  function figures(items = []) {
    return items.map(figure => `<figure class="course-figure"><a href="${escape(figure.src)}" target="_blank" rel="noopener"><img src="${escape(figure.src)}" alt="${escape(figure.caption || '题库示意图')}" loading="lazy"></a>${figure.caption ? `<figcaption>${escape(figure.caption)}</figcaption>` : ''}</figure>`).join('');
  }

  function flash(message) {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { notice.hidden = true; }, 2600);
  }

  function returnToTop() {
    window.scrollTo({top: 0, behavior: 'instant'});
    main.focus({preventScroll: true});
  }

  function updateTop() {
    const n = reviewItems().length;
    const badge = document.getElementById('review-count');
    badge.textContent = n;
    badge.hidden = !n;
    accountButton.textContent = account.email ? '我的账号' : '邮箱登录';
    document.querySelectorAll('[data-nav]').forEach(button => {
      const active = button.dataset.nav === (page === 'setup' ? (mode === 'review' ? 'review' : 'setup') : page);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  function go(destination) {
    page = destination === 'review' ? 'setup' : destination;
    if (destination === 'review') { mode = 'review'; selectedCount = null; }
    if (destination === 'setup' && mode === 'review') mode = 'chapter';
    render();
    returnToTop();
  }

  function openRound(id) {
    roundId = id;
    filter = 'all';
    lastBlank = null;
    page = 'round';
    if (account.state.activeId !== id) account.setState({...account.state, activeId: id, activeChanged: Date.now()});
    render();
    returnToTop();
  }

  function start(ids, roundMode, key, label) {
    if (!ids.length) return;
    const createdAt = Date.now();
    const id = crypto.randomUUID?.() ?? `${createdAt}-${Math.random().toString(36).slice(2)}`;
    const round = {id, ids, mode: roundMode, key, label, createdAt, updatedAt: createdAt, submittedAt: null, answers: {}, edits: {}};
    account.setState({...account.state, rounds: {...account.state.rounds, [id]: round}, activeId: id, activeChanged: createdAt});
    openRound(id);
  }

  function writeRound(round) {
    const state = account.state;
    account.setState({...state, rounds: {...state.rounds, [round.id]: round}});
  }

  function heading(roundMode, key) {
    if (roundMode === 'chapter') return byChapter.get(key)?.title ?? '章节练习';
    if (roundMode === 'type') return key;
    return roundMode === 'review' ? '错题与不熟题' : '全题库随机';
  }

  function countPicker(total) {
    const current = Math.min(selectedCount ?? total, total);
    const presets = [10, 20, 30].filter(value => value < total);
    return `<div class="field"><label for="question-count">出题数量</label><div class="count-controls">
      <input type="number" id="question-count" min="1" max="${total}" inputmode="numeric" value="${current}" aria-describedby="count-hint" ${total ? '' : 'disabled'}>
      ${[...presets, total].filter(Boolean).map(value => `<button type="button" class="chip" data-count="${value}" aria-pressed="${value === current}">${value === total ? '全部' : value}</button>`).join('')}
      </div><small id="count-hint">${total ? `可选 1 至 ${count(total)} 道` : '当前没有可出题目'}</small></div>`;
  }

  function chapterDirectory() {
    return `<ol class="chapter-directory" aria-label="章节列表">${chapters.map(chapter => {
      const total = quiz.pool(questions, 'chapter', chapter.id, {}).length;
      return `<li class="chapter-card"><div class="chapter-card-heading"><span class="chapter-number" aria-hidden="true">${String(chapter.id).padStart(2, '0')}</span>
        <div><h3>${escape(chapter.title)}</h3><p>${escape(chapter.notes.map(note => note.title).join('、'))}</p></div></div>
        <div class="chapter-card-footer"><span>${count(total)} 题</span><div>
        <button type="button" class="outline" data-guide-chapter="${chapter.id}" aria-haspopup="dialog" aria-label="${escape(chapter.title)}知识导读" ${chapter.notes.length ? '' : 'disabled'}>知识导读</button>
        <button type="button" class="primary" data-start-chapter="${chapter.id}" aria-label="开始练习 ${escape(chapter.title)}" ${total ? '' : 'disabled'}>开始练习</button>
        </div></div></li>`;
    }).join('')}</ol>`;
  }

  function openChapterGuide(chapter) {
    const notes = chapter.notes.map(note => `<section class="guide-section"><h3>${escape(note.title)}</h3>
      ${textBlocks(note.body)}${figures(note.figures)}</section>`).join('');
    dialog(`${chapter.title} · 知识导读`, `<div class="guide-content" role="region" aria-label="章节导读正文" tabindex="0">${notes}</div>`, {wide: true});
  }

  function sideSummary(total) {
    const list = currentPool();
    const represented = new Set(list.map(question => question.chapter)).size;
    const summary = mode === 'review' ? [['做错', list.filter(q => account.state.marks[q.id]?.value === 'wrong').length], ['不熟', list.filter(q => account.state.marks[q.id]?.value === 'unsure').length]]
      : mode === 'type' ? [['覆盖章节', represented], ['可选题目', total]] : types.map(type => [type, list.filter(q => q.type === type).length]);
    return `<aside class="side-card"><div class="section-cap"><span class="section-icon" aria-hidden="true">▤</span><h2>${mode === 'review' ? '复习记录' : '可练范围'}</h2></div>
      <dl class="range-list">${summary.map(([label, n]) => `<div><dt>${escape(label)}</dt><dd>${count(n)}</dd></div>`).join('')}</dl></aside>`;
  }

  function renderSetup() {
    const isChapter = mode === 'chapter';
    const total = isChapter ? 0 : currentPool().length;
    const active = account.state.rounds[account.state.activeId];
    const latestDraft = active && !active.submittedAt ? active : history().find(round => !round.submittedAt);
    const subheads = {chapter: '可先阅读本章导读，开练后按题库原顺序做完整章。', type: '同一题型跨章节出题，每轮打乱题序。', random: '从整份题库随机抽取不同章节和题型。', review: '只抽取标为做错或不熟的题，仍然整组交卷。'};
    main.innerHTML = `<section class="hero"><div class="shell hero-content"><div>
      <div class="hero-kicker"><span></span>期末复习题库</div><h1>IT 项目管理<span>练习站</span></h1>
      <p>选一组题，做完统一交卷。看解析，标记不熟的题，再练一轮。</p></div>
      <dl class="hero-stats"><div><dt>${count(chapters.length)}</dt><dd>章节</dd></div><div><dt>${count(questions.length)}</dt><dd>题目</dd></div><div><dt>${count(types.length)}</dt><dd>题型</dd></div></dl></div></section>
      <div class="shell setup-layout${isChapter ? ' chapter-setup' : ''}"><section class="setup-card" aria-labelledby="setup-title">
        <div class="section-card-heading"><h2 id="setup-title">${mode === 'review' ? '练错题与不熟题' : '开始一轮'}</h2>${latestDraft ? `<button class="text-button" type="button" data-round="${escape(latestDraft.id)}">继续上次练习</button>` : ''}</div>
        <div class="mode-controls" role="group" aria-label="练习方式">${['chapter', 'type', 'random', ...(mode === 'review' ? ['review'] : [])].map(key => `<button type="button" data-mode="${key}" aria-pressed="${mode === key}">${modes[key]}</button>`).join('')}</div>
        <p class="setup-description">${subheads[mode]}</p>
        ${isChapter ? '' : `<form id="setup-form">
          ${mode === 'type' ? `<div class="field"><label for="type">选择题型</label><select id="type">${types.map(item => `<option ${typeKey === item ? 'selected' : ''}>${escape(item)}</option>`).join('')}</select></div>` : ''}
          ${countPicker(total)}
          ${!total && mode === 'review' ? '<p class="muted">交卷后给题目标记做错或不熟，这里就会收录。</p>' : ''}
          <div class="form-actions"><button type="submit" class="primary" ${total ? '' : 'disabled'}>开始练习</button></div>
        </form>`}
      </section>${isChapter ? chapterDirectory() : sideSummary(total)}</div>`;
  }

  function renderHistory() {
    const rounds = history();
    main.innerHTML = `<div class="shell inner-page"><div class="page-title"><h1>练习记录</h1><button type="button" class="primary" data-action="home">开始新练习</button></div>
      ${rounds.length ? `<ol class="history-list">${rounds.map(round => `<li><div><h2>${escape(round.label)}</h2><p>${escape(dateFormat.format(round.createdAt))} · ${count(round.ids.length)} 题 · ${round.submittedAt ? '已交卷' : '进行中'}</p></div><button type="button" class="outline" data-round="${escape(round.id)}">${round.submittedAt ? '查看解析' : '继续作答'}</button></li>`).join('')}</ol>`
        : '<div class="empty-panel">首次开练后，这里会显示草稿和交卷记录。</div>'}</div>`;
  }

  function optionInputs(question, round, index) {
    const answer = round.answers[question.id] ?? '';
    const disabled = round.submittedAt ? 'disabled' : '';
    if (!question.options?.length) return round.submittedAt
      ? (quiz.answered(answer) ? `<div class="submitted-text"><strong>我的作答</strong>${textBlocks(answer, escape)}</div>` : '')
      : `<label class="answer-label" for="input-${escape(question.id)}">我的作答</label><textarea id="input-${escape(question.id)}" data-answer="${escape(question.id)}" rows="4" maxlength="5000" placeholder="在这里输入作答">${escape(answer)}</textarea>`;
    return `<fieldset class="options"><legend class="sr-only">第 ${index + 1} 题选项</legend>${question.options.map(option => {
      const selected = answer === option.key;
      const solution = round.submittedAt && String(question.answer).trim() === option.key;
      return `<label class="option ${solution ? 'solution' : ''}"><input type="radio" name="answer-${escape(question.id)}" data-answer="${escape(question.id)}" value="${escape(option.key)}" ${selected ? 'checked' : ''} ${disabled} aria-label="${escape(option.key)} ${escape(option.text)}"><span class="option-key" aria-hidden="true">${escape(option.key)}</span><span>${formatEmphasis(option.text)}</span>${solution ? '<small>正确答案</small>' : ''}</label>`;
    }).join('')}</fieldset>${round.submittedAt ? '' : `<button class="text-button clear-answer" type="button" data-clear="${escape(question.id)}" ${answer ? '' : 'hidden'}>清除选择</button>`}`;
  }

  function answerPanel(question) {
    const current = account.state.marks[question.id]?.value;
    return `<section class="answer-panel" aria-label="参考答案与解析"><div class="answer-block"><h3>参考答案</h3>${textBlocks(question.answer)}</div>
      <div class="answer-block"><h3>详细解析</h3>${textBlocks(question.analysis)}${figures(question.figures)}</div>
      <div class="answer-block pitfall"><h3>易错点</h3>${textBlocks(question.pitfall)}</div>
      ${question.knowledge ? `<details class="knowledge-detail"><summary>涉及知识点</summary>${textBlocks(question.knowledge)}</details>` : ''}
      ${withSource(question)}<div class="mark-row"><span>复习标记</span><div role="group" aria-label="复习标记">${Object.entries(marks).map(([key, label]) => `<button type="button" class="chip mark-${key}" data-mark="${key}" data-question="${escape(question.id)}" aria-pressed="${key === current}">${label}</button>`).join('')}</div></div></section>`;
  }

  function questionCard(round, id, index) {
    const question = byId.get(id);
    if (!question) return '';
    const answer = round.answers[id];
    const mark = account.state.marks[id]?.value;
    let stateLabel = '';
    if (round.submittedAt) {
      if (!quiz.answered(answer)) stateLabel = '<span class="tag blank-tag">未作答</span>';
      else if (question.options?.length) stateLabel = answer === String(question.answer).trim() ? '<span class="tag right-tag">答对</span>' : '<span class="tag wrong-tag">答错</span>';
      else stateLabel = '<span class="tag">已作答 · 自评</span>';
    }
    return `<article id="q-${escape(id)}" class="question-card" tabindex="-1"><div class="question-meta"><strong>第 ${index + 1} 题</strong><span>${escape(question.type)}</span>${round.mode === 'chapter' ? '' : `<span>${escape(byChapter.get(String(question.chapter))?.title)}</span>`}${stateLabel}${round.submittedAt && mark ? `<span class="tag review-tag">${marks[mark]}</span>` : ''}</div>
      <div class="question-prompt">${textBlocks(question.prompt)}</div>${figures(question.promptFigures)}
      ${optionInputs(question, round, index)}${round.submittedAt ? answerPanel(question) : ''}</article>`;
  }

  function renderRound() {
    const round = roundNow();
    if (!round) { page = 'setup'; renderSetup(); return; }
    const all = round.ids;
    const visible = round.submittedAt ? quiz.visibleIds(round, filter, account.state.marks) : all;
    const blank = quiz.visibleIds(round, 'blank', account.state.marks).length;
    const marked = quiz.visibleIds(round, 'review', account.state.marks).length;
    const reviewCount = reviewItems().length;
    main.innerHTML = `<div class="shell inner-page round-page"><div class="round-heading"><button class="text-button" type="button" data-action="home">返回选题</button>
      <div class="page-title"><div><p class="round-context">${escape(modes[round.mode])} · ${round.submittedAt ? '已交卷' : '作答中'}</p><h1>${escape(round.label)}</h1></div><div class="round-total">${count(all.length)} 题</div></div></div>
      ${round.submittedAt ? `<section class="result-tools" aria-label="重练和筛选"><div class="repeat-controls"><strong>再练一次</strong><button type="button" class="outline" data-repeat="original">按原顺序重练</button><button type="button" class="outline" data-repeat="shuffle">打乱顺序重练</button><button type="button" class="outline" data-repeat="draw">重新抽题</button><button type="button" class="outline" data-action="review" ${reviewCount ? '' : 'disabled'}>练错题和不熟题</button></div>
      <div class="filter-controls" role="group" aria-label="筛选交卷结果">${[['all', '全部答案', all.length], ['blank', '未作答', blank], ['review', '待复习', marked]].map(([key, label, n]) => `<button type="button" class="chip" data-filter="${key}" aria-pressed="${key === filter}">${label} ${n}</button>`).join('')}</div></section>` : ''}
      <div class="work-layout"><aside class="navigator side-card" aria-label="答题导航"><details id="question-nav" open><summary>答题导航</summary>
        <div id="round-stats" class="round-stats" ${round.submittedAt ? '' : 'aria-live="polite"'}></div><div class="progress-track" aria-hidden="true"><div id="round-progress"></div></div>
        <div class="question-grid" id="question-grid">${all.map((id, index) => `<button type="button" class="q-jump" data-jump="${escape(id)}" ${visible.includes(id) ? '' : 'disabled'}>${index + 1}</button>`).join('')}</div>
      </details>${round.submittedAt ? '' : '<button type="button" class="text-button blank-button" data-action="blank">跳到未答题</button><button type="button" class="primary submit-button" data-action="submit">交卷并看答案</button>'}</aside>
      <section class="question-list" aria-label="题目">${visible.length ? visible.map(id => questionCard(round, id, all.indexOf(id))).join('') : '<div class="empty-panel">这个筛选范围内没有题目。</div>'}</section></div></div>`;
    if (matchMedia('(max-width: 760px)').matches) document.getElementById('question-nav').open = false;
    updateProgress(round);
  }

  function updateProgress(round) {
    const blank = quiz.visibleIds(round, 'blank', account.state.marks).length;
    const done = round.ids.length - blank;
    document.getElementById('round-stats').textContent = `已答 ${count(done)} · 未答 ${count(blank)}`;
    document.getElementById('round-progress').style.width = `${done / round.ids.length * 100}%`;
    const jump = main.querySelector('.blank-button');
    if (jump) { jump.disabled = !blank; jump.textContent = `跳到未答题（${count(blank)}）`; }
    main.querySelectorAll('[data-jump]').forEach((button, index) => {
      const answered = quiz.answered(round.answers[button.dataset.jump]);
      button.classList.toggle('done', answered);
      button.setAttribute('aria-label', `第 ${index + 1} 题，${answered ? '已答' : '未答'}`);
    });
  }

  function render() {
    if (page === 'setup') renderSetup();
    if (page === 'round') renderRound();
    if (page === 'history') renderHistory();
    updateTop();
  }

  function updateAnswer(id, value) {
    const round = roundNow();
    if (!round || round.submittedAt || !round.ids.includes(id)) return;
    const answers = {...round.answers};
    if (quiz.answered(value)) answers[id] = value;
    else delete answers[id];
    const now = Date.now();
    writeRound({...round, answers, edits: {...round.edits, [id]: now}, updatedAt: now});
    const clear = document.getElementById(`q-${id}`).querySelector('[data-clear]');
    if (clear) clear.hidden = !quiz.answered(value);
    updateProgress(roundNow());
  }

  function jumpTo(id) {
    const target = document.getElementById(`q-${id}`);
    if (!target) return;
    target.focus({preventScroll: true});
    target.scrollIntoView({block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }

  function setMark(id, value) {
    const round = roundNow();
    if (!round?.submittedAt || !round.ids.includes(id) || !Object.hasOwn(marks, value)) return;
    const state = account.state;
    account.setState({...state, marks: {...state.marks, [id]: {value, changed: Date.now()}}});
    const top = window.scrollY;
    render();
    window.scrollTo({top, behavior: 'instant'});
    document.getElementById(`q-${id}`)?.querySelector(`[data-mark="${value}"]`)?.focus({preventScroll: true});
    flash(`已标记为${marks[value]}`);
  }

  function dialog(title, content, {showClose = true, wide = false} = {}) {
    modal.classList.toggle('guide-dialog', wide);
    modal.innerHTML = `<div class="dialog-heading"><h2 id="modal-title">${escape(title)}</h2>${showClose ? '<button type="button" class="dialog-close" data-dialog="close" aria-label="关闭">×</button>' : ''}</div>${content}`;
    if (!modal.open) modal.showModal();
  }

  function confirmSubmit() {
    const round = roundNow();
    const n = quiz.visibleIds(round, 'blank', account.state.marks).length;
    dialog('交卷并查看答案', `<p>${n ? `还有 ${count(n)} 题未作答，交卷后会标为未作答。` : '本组题目已全部作答。'}交卷后可以看解析和重练。</p>
      <div class="dialog-actions"><button type="button" class="outline" data-dialog="close">继续检查</button><button type="button" class="primary" data-dialog="submit">确认交卷</button></div>`);
  }

  function showAccount() {
    if (account.email) {
      dialog('我的账号', `<p class="account-email">${escape(account.email)}</p><p>${escape(storageStatus.textContent)}</p><div class="dialog-actions"><button class="outline" type="button" data-dialog="resync">重新同步</button><button class="outline" type="button" data-dialog="logout">退出登录</button></div><p class="form-message" role="status"></p>`);
      return;
    }
    const available = location.protocol !== 'file:';
    dialog('邮箱登录', `<p>${available ? '验证邮箱后，草稿、交卷记录和复习标记可以跨设备同步。' : '在线打开练习站后即可使用邮箱登录。当前仍可保存游客进度。'}</p>
      ${available ? '<form id="email-form"><div class="field"><label for="email">邮箱地址</label><input type="email" required id="email" maxlength="254" autocomplete="email" placeholder="请输入邮箱地址"></div><p class="form-message" role="status"></p><div class="dialog-actions"><button class="primary" type="submit">发送验证码</button></div></form>' : '<div class="dialog-actions"><button class="outline" type="button" data-dialog="close">继续练习</button></div>'}`);
  }

  function showCode(email) {
    dialog('输入邮箱验证码', `<p>验证码已发送至 <strong>${escape(email)}</strong>。</p><form id="code-form" data-email="${escape(email)}"><div class="field"><label for="code">验证码</label><input type="text" id="code" required minlength="6" maxlength="6" pattern="[0-9]{6}" inputmode="numeric" autocomplete="one-time-code"></div>
      <p class="form-message" role="status"></p><div class="dialog-actions"><button class="outline" type="button" data-dialog="change-email">更换邮箱</button><button class="outline" type="button" data-dialog="resend">重发验证码</button><button class="primary" type="submit">登录</button></div></form>`);
  }

  function showImport(snapshot) {
    importSnapshot = snapshot;
    dialog('导入游客进度', `<p>此浏览器有游客草稿、交卷记录或复习标记。</p><p>${snapshot.state ? '账号已有进度。合并会保留双方的练习记录，同一道题已有的账号复习标记予以保留。' : '可以把此浏览器的游客进度带入账号。'}</p>
      <div class="dialog-actions"><button class="outline" type="button" data-dialog="skip-import">保留账号进度</button><button class="primary" type="button" data-dialog="import">${snapshot.state ? '合并游客进度' : '导入游客进度'}</button></div>`, {showClose: false});
  }

  function accountReady() {
    modal.close();
    go('setup');
    flash('邮箱登录成功');
  }

  async function loginAction(form, action) {
    const buttons = form.querySelectorAll('button');
    buttons.forEach(button => { button.disabled = true; });
    const message = form.querySelector('.form-message');
    if (message) message.textContent = '';
    try { await action(message); }
    catch (error) { if (message) message.textContent = error.message; }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  }

  document.querySelectorAll('[data-nav]').forEach(button => button.addEventListener('click', () => go(button.dataset.nav)));
  document.getElementById('brand').addEventListener('click', () => go('setup'));
  accountButton.addEventListener('click', showAccount);

  main.addEventListener('submit', event => {
    if (event.target.id !== 'setup-form') return;
    event.preventDefault();
    const pool = currentPool();
    const input = document.getElementById('question-count');
    const key = selectedKey();
    start(quiz.choose(pool, input ? input.valueAsNumber : pool.length, mode === 'type' || mode === 'random'), mode, key, heading(mode, key));
  });

  main.addEventListener('input', event => {
    const target = event.target;
    if (target.dataset.answer && target.tagName === 'TEXTAREA') updateAnswer(target.dataset.answer, target.value);
    if (target.id === 'question-count') {
      selectedCount = Number.isFinite(target.valueAsNumber) ? target.valueAsNumber : null;
      main.querySelectorAll('[data-count]').forEach(item => item.setAttribute('aria-pressed', String(Number(item.dataset.count) === selectedCount)));
    }
  });

  main.addEventListener('change', event => {
    const target = event.target;
    if (target.dataset.answer && target.type === 'radio') updateAnswer(target.dataset.answer, target.value);
    if (target.id === 'type') {
      typeKey = target.value;
      selectedCount = null;
      render();
      document.getElementById(target.id).focus({preventScroll: true});
    }
  });

  main.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const action = button.dataset;
    const round = roundNow();
    if (action.guideChapter) openChapterGuide(byChapter.get(action.guideChapter));
    if (action.startChapter) {
      const key = action.startChapter;
      const list = quiz.pool(questions, 'chapter', key, {});
      start(quiz.choose(list, list.length, false), 'chapter', key, heading('chapter', key));
    }
    if (action.mode) {
      mode = action.mode;
      selectedCount = null;
      render();
      main.querySelector(`[data-mode="${mode}"]`).focus({preventScroll: true});
    }
    if (action.count) {
      const input = document.getElementById('question-count');
      input.value = action.count;
      input.dispatchEvent(new Event('input', {bubbles: true}));
    }
    if (action.round) openRound(action.round);
    if (action.jump) jumpTo(action.jump);
    if (action.filter) {
      filter = action.filter;
      render();
      main.querySelector(`[data-filter="${filter}"]`).focus({preventScroll: true});
    }
    if (action.clear) {
      document.getElementById(`q-${action.clear}`).querySelector('input:checked')?.focus({preventScroll: true});
      document.getElementById(`q-${action.clear}`).querySelectorAll('input').forEach(input => { input.checked = false; });
      updateAnswer(action.clear, '');
    }
    if (action.mark) setMark(action.question, action.mark);
    if (action.repeat && round?.submittedAt) {
      const newDraw = action.repeat === 'draw';
      const list = newDraw ? quiz.pool(questions, round.mode, round.key, account.state.marks) : quiz.sameGroup(questions, round.ids);
      if (!list.length) { flash('当前没有可抽取的待复习题'); return; }
      const shuffle = action.repeat === 'shuffle' || (newDraw && ['type', 'random'].includes(round.mode));
      start(quiz.choose(list, newDraw && round.mode === 'chapter' ? list.length : round.ids.length, shuffle, Math.random, round.ids), round.mode, round.key, round.label);
    }
    if (action.action === 'home') go('setup');
    if (action.action === 'review') go('review');
    if (action.action === 'submit' && round && !round.submittedAt) confirmSubmit();
    if (action.action === 'blank' && round) {
      const blanks = quiz.visibleIds(round, 'blank', account.state.marks);
      const next = Math.max(0, (blanks.indexOf(lastBlank) + 1) % blanks.length);
      lastBlank = blanks[next];
      if (lastBlank) jumpTo(lastBlank);
    }
  });

  modal.addEventListener('cancel', event => { if (importSnapshot) event.preventDefault(); });
  modal.addEventListener('click', event => {
    const action = event.target.closest('[data-dialog]')?.dataset.dialog;
    if (action === 'close') modal.close();
    if (action === 'submit') {
      const round = roundNow();
      if (!round || round.submittedAt) return;
      const now = Date.now();
      writeRound({...round, submittedAt: now, updatedAt: now});
      modal.close();
      render();
      returnToTop();
    }
    if (action === 'change-email') showAccount();
    if (action === 'resend') {
      const form = document.getElementById('code-form');
      void loginAction(form, async message => { await account.sendCode(form.dataset.email); message.textContent = '已重新发送验证码。'; });
    }
    if (action === 'import' || action === 'skip-import') {
      const snapshot = importSnapshot;
      importSnapshot = null;
      account.completeImport(snapshot, action === 'import' ? 'merge' : 'keep');
      accountReady();
    }
    if (action === 'resync') void loginAction(modal, async message => {
      if (await account.refresh()) render();
      message.textContent = storageStatus.textContent;
    });
    if (action === 'logout') void loginAction(modal, async () => { await account.logout(); modal.close(); go('setup'); });
  });

  modal.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    if (form.id === 'email-form') void loginAction(form, async () => {
      const email = form.querySelector('#email').value.trim();
      await account.sendCode(email);
      showCode(email);
    });
    if (form.id === 'code-form') void loginAction(form, async () => {
      const snapshot = await account.verify(form.dataset.email, form.querySelector('#code').value.trim());
      if (account.needsImport(snapshot.email)) showImport(snapshot);
      else { account.useAccount(snapshot); accountReady(); }
    });
  });

  account.onStatus(message => { storageStatus.textContent = message; });
  const refresh = async () => {
    if (!modal.open && await account.refresh() && !main.contains(document.activeElement?.closest('textarea'))) render();
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refresh(); });
  window.addEventListener('online', refresh);
  render();
  void refresh();
})();
