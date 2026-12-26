// Browsers slow a hidden page's timers to a crawl, but leave worker timers alone.
// So the metronome lives in here and the page just listens for ticks.

let timer;

self.onmessage = ({ data }) => {
  clearInterval(timer);
  if (data > 0) timer = setInterval(() => self.postMessage(0), data);
};
