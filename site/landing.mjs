const story = document.querySelector('.story');
const steps = [...document.querySelectorAll('.story-list li')];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const trace = document.querySelector('.stage-message p');
const traceDetail = document.querySelector('.stage-message code');
const traces = [
  ['“Hello” → Sandbox', 'synthetic inbound message'],
  ['Sandbox → Your bot', 'webhook event dispatched'],
  ['Your bot → “Echo: hello”', 'bot sends a response'],
  ['“Hello” → “Echo: hello”', 'response and events inspected'],
];
let queued = false;
function updateStory() {
  queued = false;
  if (!story) return;
  const travel = Math.max(1, story.offsetHeight - innerHeight);
  const progress = Math.max(0, Math.min(.999, -story.getBoundingClientRect().top / travel));
  const index = Math.floor(progress * steps.length);
  story.dataset.stage = String(index);
  steps.forEach((step, i) => step.classList.toggle('active', i === index));
  if (trace && traceDetail && !motion.matches && innerWidth > 800) {
    trace.textContent = traces[index][0];
    traceDetail.textContent = traces[index][1];
  } else if (trace && traceDetail) {
    trace.textContent = traces[3][0];
    traceDetail.textContent = traces[3][1];
  }
}
function schedule() { if (!queued) { queued = true; requestAnimationFrame(updateStory); } }
addEventListener('scroll', schedule, { passive: true });
addEventListener('resize', schedule);
motion.addEventListener('change', schedule);
updateStory();
