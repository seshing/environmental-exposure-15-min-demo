const guide = document.querySelector('#site-guide');
const title = document.querySelector('#guide-title');
const description = document.querySelector('#guide-description');
const progress = document.querySelector('#guide-progress');
const next = document.querySelector('#guide-next');
const video = document.querySelector('#guide-video');
const media = document.querySelector('#guide-media');
const play = document.querySelector('#guide-play');
const seek = document.querySelector('#guide-seek');
const replay = document.querySelector('#guide-replay');
const storageKey = 'voxcity-guide-seen';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const steps = [
  ['Access–Exposure Trade-offs Across U.S. Cities',
    'Explore how walking access to daily destinations relates to residential nature exposure and openness. The Environmental Exposure Index (EEI) combines nature exposure and openness.'],
  ['Explore the U.S.',
    'City profile compares metropolitan areas by accessibility and EEI. Local trade-off shows how the two correlate across census block groups within each metro area. Select a city dot to zoom in.', 'national'],
  ['Explore a city',
    'Explore walking-time bands based on mean walking time across nine destination categories. Preservation capacity shows the share of residents in the 15-minute zone who meet each outer-band exposure benchmark. Select a green point to open a 3D model.', 'city'],
  ['Explore Buildings',
    'Select a building to compare its EEI and accessibility with the metro reference. Select a 5 m model layer to see nature view (exposure to trees, grass and water) and openness (unobstructed view distance).', 'building'],
];

let step = 0;

function showStep() {
  const [heading, text, clip] = steps[step];
  title.textContent = heading;
  description.textContent = text;
  progress.textContent = 'Step ' + (step + 1) + ' of ' + steps.length;
  next.textContent = step === steps.length - 1 ? 'Explore' : 'Next';
  media.hidden = !clip;
  seek.value = 0;
  seek.disabled = true;
  if (clip) {
    video.poster = 'guide-media/' + clip + '.jpg';
    video.src = 'guide-media/' + clip + '.mp4';
    if (!reducedMotion.matches) video.play().catch(() => {});
  }
  title.focus();
}

function openGuide() {
  step = 0;
  guide.showModal();
  showStep();
}

next.onclick = () => {
  if (step === steps.length - 1) guide.close();
  else { step += 1; showStep(); }
};

document.querySelector('#guide-skip').onclick = () => guide.close();
replay.onclick = openGuide;
play.onclick = () => {
  if (video.paused) video.play().catch(() => {});
  else video.pause();
};
function updatePlayback() {
  play.textContent = video.paused ? 'Play' : 'Pause';
  seek.disabled = !Number.isFinite(video.duration);
  if (!seek.disabled) {
    seek.max = video.duration;
    seek.value = video.currentTime;
  }
}
for (const event of ['play', 'pause', 'loadedmetadata', 'timeupdate', 'emptied']) {
  video.addEventListener(event, updatePlayback);
}
seek.oninput = () => { video.currentTime = Number(seek.value); };
guide.addEventListener('keydown', event => {
  if (event.key === 'Escape') event.stopPropagation();
});
guide.addEventListener('close', () => {
  video.pause();
  video.removeAttribute('src');
  video.load();
  media.hidden = true;
  try { localStorage.setItem(storageKey, '1'); } catch {}
  replay.focus({preventScroll:true});
});

let seen = false;
try { seen = localStorage.getItem(storageKey) === '1'; } catch {}
// First visit: a small card beside the map; the full guide opens from it or from the footer.
const welcome = document.querySelector('#welcome');
function closeWelcome() {
  if (welcome.hidden) return;
  welcome.hidden = true;
  try { localStorage.setItem(storageKey, '1'); } catch {}
}
document.querySelector('#welcome-close').onclick = closeWelcome;
document.querySelector('#welcome-tour').onclick = () => { closeWelcome(); openGuide(); };
document.addEventListener('city-opened', closeWelcome);
if (!seen && !location.hash) welcome.hidden = false;
