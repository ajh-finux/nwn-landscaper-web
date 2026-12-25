/** Standalone browser module; no editor, save, publish or restart integration. */
export const DEVELOPMENT_EXPORT_ENDPOINT = '/api/development-export';

const JOB_STATES = new Set(['queued', 'running', 'verified', 'blocked']);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const opaque = value => typeof value === 'string' && value.trim().length > 0;
const revision = value => opaque(value) || (Number.isSafeInteger(value) && value >= 0);
const display = (value, fallback) => typeof value === 'string' && value.trim()
  ? value.slice(0, 1000) : fallback;

function checkEndpoint(endpoint) {
  if (endpoint !== DEVELOPMENT_EXPORT_ENDPOINT) {
    throw new TypeError('Only /api/development-export is permitted.');
  }
}

/** Transport contract: (constantEndpoint, JSON body, { signal }) => Promise<JSON>. */
export function createFetchTransport({ fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required.');
  return async (endpoint, body, { signal } = {}) => {
    checkEndpoint(endpoint);
    // Resolve against the document's actual origin, not a potentially foreign <base>.
    const origin = globalThis.location?.origin;
    const url = origin && origin !== 'null' ? new URL(endpoint, origin).href : endpoint;
    const response = await fetchImpl(url, {
      method: 'POST',
      mode: 'same-origin',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    let result;
    try { result = await response.json(); }
    catch (error) { if (response.ok) throw error; }
    if (response.ok) return result;
    // A structured 4xx rejection is terminal; a 5xx is potentially ambiguous.
    if (response.status >= 400 && response.status < 500 && result?.status === 'blocked') {
      return result;
    }
    if (response.status === 409 || response.status === 412) {
      return { status: 'blocked', reason: 'The server rejected the plan or saved revision as stale.' };
    }
    throw new Error(`Development export request failed (HTTP ${response.status}).`);
  };
}

const defaultSchedule = (callback, delay) => {
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
};

/**
 * Coordinator supplies the allowlist and the CURRENT saved workspace revision.
 * A change of area or revision invalidates all previous responses, even A -> B -> A.
 * schedule(callback, delay) must schedule asynchronously and return a cancellation function.
 */
export function createDevelopmentExport({
  allowedAreaIds,
  endpoint = DEVELOPMENT_EXPORT_ENDPOINT,
  transport = createFetchTransport(),
  pollIntervalMs = 1000,
  schedule = defaultSchedule,
} = {}) {
  checkEndpoint(endpoint);
  if (typeof transport !== 'function' || typeof schedule !== 'function') {
    throw new TypeError('transport and schedule must be functions.');
  }
  if (!allowedAreaIds || typeof allowedAreaIds === 'string' ||
      typeof allowedAreaIds[Symbol.iterator] !== 'function') {
    throw new TypeError('An explicit area allowlist is required.');
  }
  const allowed = new Set(allowedAreaIds);
  if ([...allowed].some(id => !opaque(id))) throw new TypeError('Invalid area allowlist.');
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0 || pollIntervalMs > 2147483647) {
    throw new TypeError('Invalid polling interval.');
  }

  let areaId = null;
  let savedRevision = null;
  let epoch = 0;
  let disposed = false;
  let active = null;
  let pendingPoll = null;
  let planId = null;
  let jobId = null;
  let state;
  const listeners = new Set();
  const validContext = () => allowed.has(areaId) && revision(savedRevision);
  const idleMessage = () => !allowed.has(areaId) ? 'Select an allowlisted area.'
    : !revision(savedRevision) ? 'A saved workspace revision is required.'
      : 'Preview the saved workspace before staging.';

  function publish(phase, message, summary = state?.summary ?? '') {
    const snapshot = Object.freeze({
      areaId, savedRevision, phase, message, summary,
      canPreview: !disposed && validContext() && ['idle', 'error', 'blocked'].includes(phase),
      canStage: !disposed && validContext() && planId !== null &&
        ['ready', 'stage-uncertain'].includes(phase),
      canRetryPoll: !disposed && jobId !== null && phase === 'poll-error',
    });
    state = snapshot;
    for (const listener of [...listeners]) {
      if (state !== snapshot) break; // A listener may have changed context synchronously.
      try { listener(snapshot); }
      catch { /* A failed observer must not change the request's outcome. */ }
    }
  }

  function cancelPoll() {
    const pending = pendingPoll;
    pendingPoll = null;
    pending?.cancel?.();
  }

  function invalidate() {
    epoch++;
    cancelPoll();
    const previous = active;
    active = null;
    planId = null;
    jobId = null;
    previous?.abort.abort();
  }

  function setContext(context = {}) {
    if (disposed) return;
    const nextArea = typeof context.areaId === 'string' ? context.areaId : null;
    const nextRevision = revision(context.savedRevision) ? context.savedRevision : null;
    if (Object.is(nextArea, areaId) && Object.is(nextRevision, savedRevision)) return;
    invalidate();
    areaId = nextArea;
    savedRevision = nextRevision;
    publish('idle', idleMessage(), '');
  }

  function begin(phase, message, summary) {
    const request = { epoch, areaId, savedRevision, abort: new AbortController() };
    active = request;
    publish(phase, message, summary);
    return request;
  }

  function current(request) {
    return !disposed && active === request && epoch === request.epoch &&
      !request.abort.signal.aborted;
  }

  function send(request, body) {
    return transport(endpoint, body, { signal: request.abort.signal });
  }

  // Echoes are optional; if present, they must match exactly, with no coercion.
  function matching(result, request, ids = {}) {
    return (!own(result, 'areaId') || result.areaId === request.areaId) &&
      (!own(result, 'expectedRevision') || Object.is(result.expectedRevision, request.savedRevision)) &&
      Object.entries(ids).every(([key, value]) => !own(result, key) || result[key] === value);
  }

  function block(reason) {
    planId = null;
    jobId = null;
    cancelPoll();
    publish('blocked', display(reason, 'The server blocked development export.'));
  }

  async function preview() {
    if (!state.canPreview) return false;
    planId = null;
    jobId = null;
    const request = begin('previewing', 'Requesting preview…', '');
    if (!current(request)) return false;
    try {
      const result = await send(request, {
        areaId: request.areaId,
        expectedRevision: request.savedRevision,
      });
      if (!current(request)) return false;
      active = null;
      if (!record(result)) {
        publish('error', 'Invalid preview response.');
        return false;
      }
      if (!matching(result, request)) {
        block('Preview rejected: the returned area or revision does not match.');
        return false;
      }
      if (result.status === 'blocked') {
        block(result.reason);
        return false;
      }
      if (!opaque(result.planId)) {
        publish('error', 'Preview did not return a valid plan ID.');
        return false;
      }
      planId = result.planId;
      publish('ready', 'Preview ready. Review it before staging.',
        display(result.summary, 'Server preview plan received.'));
      return true;
    } catch {
      if (!current(request)) return false;
      active = null;
      publish('error', 'Preview request failed. Retry preview.');
      return false;
    }
  }

  function scheduleNext(requestEpoch, expectedJobId) {
    if (disposed || epoch !== requestEpoch || jobId !== expectedJobId ||
        active || pendingPoll || !['queued', 'running'].includes(state.phase)) return;
    const token = { cancel: null };
    pendingPoll = token;
    try {
      token.cancel = schedule(() => {
        if (pendingPoll !== token) return;
        pendingPoll = null;
        return poll();
      }, pollIntervalMs);
    } catch {
      if (pendingPoll !== token) return;
      pendingPoll = null;
      publish('poll-error', 'Status polling could not be scheduled. Retry status.');
    }
  }

  function acceptJobState(result, requestEpoch, expectedJobId, status) {
    if (status === 'blocked') { block(result.reason); return false; }
    if (status === 'verified') {
      publish('verified', 'Development staging verified.');
      return true;
    }
    publish(status, status === 'queued' ? 'Development staging queued.' : 'Development staging running.');
    scheduleNext(requestEpoch, expectedJobId);
    return true;
  }

  async function stage() {
    if (!state.canStage) return false; // Double clicks and accepted plans cannot resubmit.
    const submittedPlan = planId;
    const request = begin('staging', 'Submitting the previewed plan…');
    if (!current(request)) return false;
    let result;
    try {
      // No operation selector, area, commands, paths or export settings are sent.
      result = await send(request, { planId: submittedPlan, expectedRevision: request.savedRevision });
    } catch {
      if (!current(request)) return false;
      active = null;
      publish('stage-uncertain', 'Stage outcome unknown. Retry the same plan; do not create a new one.');
      return false;
    }
    if (!current(request)) return false;
    active = null;
    if (record(result) && !matching(result, request, { planId: submittedPlan })) {
      block('Stage response rejected: the plan, area or revision does not match.');
      return false;
    }
    if (record(result) && result.status === 'blocked') { block(result.reason); return false; }
    const status = record(result) && !own(result, 'status') ? 'queued' : result?.status;
    if (!record(result) || !opaque(result.jobId) || !JOB_STATES.has(status)) {
      publish('stage-uncertain', 'Invalid stage response. Retry the same plan to recover its job.');
      return false;
    }
    jobId = result.jobId;
    planId = null; // Accepted: no further stage submissions for this plan.
    return acceptJobState(result, request.epoch, result.jobId, status);
  }

  async function poll() {
    if (disposed || active || jobId === null ||
        !['queued', 'running', 'poll-error'].includes(state.phase)) return false;
    const expectedJobId = jobId;
    // Preserve queued/running status while polling; do not enable additional requests.
    const request = begin(state.phase === 'poll-error' ? 'running' : state.phase,
      'Checking development staging status…');
    if (!current(request)) return false;
    let result;
    try { result = await send(request, { jobId: expectedJobId }); }
    catch {
      if (!current(request)) return false;
      active = null;
      publish('poll-error', 'Status request failed. Retry status; do not stage again.');
      return false;
    }
    if (!current(request)) return false;
    active = null;
    if (record(result) && !matching(result, request, { jobId: expectedJobId })) {
      block('Status response rejected: the job, area or revision does not match.');
      return false;
    }
    if (!record(result) || !JOB_STATES.has(result.status)) {
      publish('poll-error', 'Invalid status response. Retry status.');
      return false;
    }
    return acceptJobState(result, request.epoch, expectedJobId, result.status);
  }

  function retryPoll() {
    return state.canRetryPoll ? poll() : Promise.resolve(false);
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function.');
    if (disposed) return () => {};
    listeners.add(listener);
    try { listener(state); }
    catch (error) { listeners.delete(listener); throw error; }
    return () => listeners.delete(listener);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    invalidate();
    publish('disposed', 'Development export closed.', '');
    listeners.clear();
  }

  publish('idle', idleMessage(), '');
  return Object.freeze({ setContext, preview, stage, retryPoll, subscribe, dispose, getState: () => state });
}

/** Minimal DOM renderer. Mount in a dedicated editor-owned container. */
export function mountDevelopmentExport(root, controller) {
  const doc = root.ownerDocument;
  const panel = doc.createElement('section');
  panel.setAttribute('aria-label', 'Stage for Development');
  const heading = doc.createElement('h3');
  heading.textContent = 'Stage for Development';
  const context = doc.createElement('p');
  const status = doc.createElement('p');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  const summary = doc.createElement('p');
  const preview = doc.createElement('button');
  const stage = doc.createElement('button');
  const retry = doc.createElement('button');
  for (const button of [preview, stage, retry]) button.type = 'button';
  preview.textContent = 'Preview';
  retry.textContent = 'Retry status';
  const onPreview = () => { void controller.preview(); };
  const onStage = () => { void controller.stage(); };
  const onRetry = () => { void controller.retryPoll(); };
  preview.addEventListener('click', onPreview);
  stage.addEventListener('click', onStage);
  retry.addEventListener('click', onRetry);
  panel.append(heading, context, status, summary, preview, stage, retry);
  root.append(panel);
  const unsubscribe = controller.subscribe(state => {
    panel.setAttribute('data-phase', state.phase);
    context.textContent = `Area: ${state.areaId ?? 'None'} · Saved revision: ${state.savedRevision ?? 'None'}`;
    status.textContent = `${state.phase === 'blocked' ? 'Blocked: ' : ''}${state.message}`;
    summary.textContent = state.summary;
    summary.hidden = !state.summary;
    preview.disabled = !state.canPreview;
    stage.disabled = !state.canStage;
    stage.textContent = state.phase === 'stage-uncertain' ? 'Retry same plan' : 'Stage for Development';
    retry.disabled = !state.canRetryPoll;
    retry.hidden = !state.canRetryPoll;
  });
  return () => {
    unsubscribe();
    preview.removeEventListener('click', onPreview);
    stage.removeEventListener('click', onStage);
    retry.removeEventListener('click', onRetry);
    panel.remove();
  };
}
