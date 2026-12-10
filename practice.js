(() => {
  function emptyState() {
    return {rounds: {}, marks: {}, activeId: null};
  }

  function needsReview(mark) {
    return mark?.value === 'wrong' || mark?.value === 'unsure';
  }

  function pool(questions, mode, key, marks) {
    switch (mode) {
      case 'chapter': return questions.filter(question => String(question.chapter) === String(key));
      case 'type': return questions.filter(question => question.type === key);
      case 'review': return questions.filter(question => needsReview(marks[question.id]));
      default: return questions;
    }
  }

  function sameGroup(questions, ids) {
    const selected = new Set(ids);
    return questions.filter(question => selected.has(question.id));
  }

  function choose(questions, count, shuffle, random = Math.random, previous = []) {
    const ids = questions.map(question => question.id);
    if (shuffle) {
      for (let end = ids.length - 1; end > 0; end--) {
        const next = Math.floor(random() * (end + 1));
        [ids[end], ids[next]] = [ids[next], ids[end]];
      }
    }
    const size = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : ids.length;
    const selected = ids.slice(0, size);
    if (shuffle && selected.length > 1 && selected.length === previous.length && selected.every((id, index) => id === previous[index])) {
      [selected[0], selected[1]] = [selected[1], selected[0]];
    }
    return selected;
  }

  function answered(answer) {
    return typeof answer === 'string' && answer.trim().length > 0;
  }

  function visibleIds(round, filter, marks) {
    if (filter === 'blank') return round.ids.filter(id => !answered(round.answers[id]));
    if (filter === 'review') return round.ids.filter(id => needsReview(marks[id]));
    return round.ids;
  }

  function mergeRound(base, incoming) {
    if (!base) return incoming;
    if (base.submittedAt || incoming.submittedAt) {
      if (!base.submittedAt) return incoming;
      if (!incoming.submittedAt) return base;
      return base.submittedAt <= incoming.submittedAt ? base : incoming;
    }
    const latest = incoming.updatedAt > base.updatedAt ? incoming : base;
    const answers = {...base.answers};
    const edits = {...base.edits};
    for (const [id, change] of Object.entries(incoming.edits)) {
      if (change <= (edits[id] ?? 0)) continue;
      edits[id] = change;
      if (answered(incoming.answers[id])) answers[id] = incoming.answers[id];
      else delete answers[id];
    }
    return {...latest, answers, edits};
  }

  function mergeStates(base, incoming, preserveAccount = false) {
    base ??= emptyState();
    incoming ??= emptyState();
    const rounds = {...base.rounds};
    for (const [id, round] of Object.entries(incoming.rounds)) rounds[id] = mergeRound(rounds[id], round);
    const marks = {...base.marks};
    for (const [id, mark] of Object.entries(incoming.marks)) {
      if (!marks[id] || (!preserveAccount && mark.changed > marks[id].changed)) marks[id] = mark;
    }
    const activeId = preserveAccount ? (base.activeId ?? incoming.activeId)
      : ((incoming.activeChanged ?? 0) > (base.activeChanged ?? 0) ? incoming.activeId : base.activeId);
    return {rounds, marks, activeId, activeChanged: Math.max(base.activeChanged ?? 0, incoming.activeChanged ?? 0)};
  }

  globalThis.PRACTICE = {emptyState, needsReview, pool, sameGroup, choose, answered, visibleIds, mergeStates};
})();
