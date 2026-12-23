const QUIET_MS = 60_000;
let lastChime = -Infinity;
let audio: AudioContext | undefined;

/** The legacy two-tone chime, at most once a minute. */
export function chime(now = performance.now()) {
  if (now - lastChime < QUIET_MS || typeof AudioContext === "undefined") return;
  lastChime = now;
  try {
    audio ??= new AudioContext();
    const context = audio;
    void context.resume().catch(() => undefined);
    [660, 880].forEach((frequency, i) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const at = context.currentTime + i * 0.18;
      oscillator.frequency.value = frequency;
      oscillator.type = "sine";
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.08, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.45);
    });
  } catch {
    // No audio device: the chime is optional.
  }
}
