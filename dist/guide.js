const guide = document.querySelector('#site-guide');
const title = document.querySelector('#guide-title');
const description = document.querySelector('#guide-description');
const progress = document.querySelector('#guide-progress');
const next = document.querySelector('#guide-next');
const video = document.querySelector('#guide-video');
const media = document.querySelector('#guide-media');
const play = document.querySelector('#guide-play');
const chapterList = document.querySelector('#guide-chapters');
const replay = document.querySelector('#guide-replay');
const storageKey = 'voxcity-guide-seen';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const steps = [
  ['Access–Exposure Trade-offs Across U.S. Cities',
    'Explore how walking access to daily destinations relates to residential nature exposure and openness. The Environmental Exposure Index (EEI) combines nature exposure and openness.'],
  ['Explore the U.S.',
    'City profile compares metropolitan areas by accessibility and EEI. Local trade-off shows how the two correlate across census block groups within each metro area.', 'national'],
  ['Explore a city',
    'Explore walking-time bands based on mean walking time across nine destination categories. Preservation capacity shows the share of residents in the 15-minute zone who meet each outer-band exposure benchmark.', 'city'],
  ['Explore Buildings',
    'Each 5 m model layer shows nature view (exposure to trees, grass and water) and openness (unobstructed view distance).', 'building'],
];

// What happens in each clip and when it starts, in seconds (printed by scripts/record_guide.mjs).
const clips = {
  national: [[0, 'Switch between City profile and Local trade-off'], [4.75, 'Point at a color to find cities with the same profile', 'Tap a color to find cities with the same profile'], [8.75, 'Click a city to open its results', 'Tap a city to open its results']],
  city: [[0, 'Read how the city compares with others in the U.S.'], [3, 'Switch the map between walking time and EEI'], [7.62, 'Click a green point to open its 3D model', 'Tap a green point to open its 3D model']],
  building: [[0, 'Choose Nature view or Openness'], [4.15, 'Right-drag to rotate, scroll to zoom', 'Turn two fingers to rotate, pinch to zoom'], [7.82, 'Click a building to compare it with the metro area', 'Tap a building to compare it with the metro area']],
};
const touch = matchMedia('(hover: none) and (pointer: coarse)');

let step = 0, chapters = [], activeChapter = -1, progressFrame;

function buildChapters() {
  activeChapter = -1;
  chapterList.replaceChildren(...chapters.map(([start, text, touchText], i) => {
    const item = document.createElement('li'), button = document.createElement('button');
    const number = document.createElement('span'), label = document.createElement('span'), bar = document.createElement('i');
    button.type = 'button';
    number.className = 'chapter-number'; number.textContent = i + 1;
    label.className = 'chapter-text'; label.textContent = touch.matches && touchText || text;
    bar.className = 'chapter-bar';
    button.append(bar, number, label);
    button.onclick = () => { video.currentTime = start + .01; video.play().catch(() => {}); };
    item.append(button);
    return item;
  }));
  updateChapters();
}
function updateChapters() {
  const time = video.currentTime || 0;
  const index = Math.max(0, chapters.findLastIndex(([start]) => time >= start));
  chapters.forEach(([start], i) => {
    const end = chapters[i + 1]?.[0] ?? video.duration;
    const share = i < index ? 1 : i > index || !end ? 0 : Math.min(1, (time - start) / (end - start));
    chapterList.children[i].style.setProperty('--share', share);
  });
  if (index === activeChapter) return;
  activeChapter = index;
  [...chapterList.children].forEach((item, i) => {
    if (i === index) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
  });
}
// Fill the bar smoothly while the clip plays; the video reports its own time only a few times a second.
function followVideo() {
  cancelAnimationFrame(progressFrame);
  updateChapters();
  if (!video.paused && guide.open) progressFrame = requestAnimationFrame(followVideo);
}

function showStep() {
  const [heading, text, clip] = steps[step];
  title.textContent = heading;
  description.textContent = text;
  progress.textContent = (step + 1) + ' / ' + steps.length;
  progress.setAttribute('aria-label', 'Part ' + (step + 1) + ' of ' + steps.length);
  next.textContent = step === steps.length - 1 ? 'Explore' : 'Next';
  media.hidden = !clip;
  chapters = clip ? clips[clip] : [];
  buildChapters();
  if (clip) {
    video.poster = 'guide-media/' + clip + '.jpg?v=8';
    video.src = 'guide-media/' + clip + '.mp4?v=8';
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
  followVideo();
}
for (const event of ['play', 'pause', 'loadedmetadata', 'seeked', 'emptied']) {
  video.addEventListener(event, updatePlayback);
}
guide.addEventListener('keydown', event => {
  if (event.key === 'Escape') event.stopPropagation();
});
guide.addEventListener('close', () => {
  if (guide.open) return; // reopened before this event arrived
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
