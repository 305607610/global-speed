/* Generates a short looping demo video locally, so the test pages work offline. */
(() => {
  const MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

  function pickMimeType() {
    if (!window.MediaRecorder?.isTypeSupported) return '';
    return MIME_CANDIDATES.find((type) => window.MediaRecorder.isTypeSupported(type)) || '';
  }

  async function recordDemoVideo({ duration = 3500, width = 480, height = 270, fps = 30 } = {}) {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
      throw new Error('当前浏览器不支持 MediaRecorder，无法生成本地示例视频');
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(fps);
    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    const stopped = new Promise((resolve) => {
      recorder.addEventListener('stop', resolve, { once: true });
    });

    const startedAt = performance.now();
    let frameHandle = 0;

    const draw = (now) => {
      const elapsed = (now - startedAt) / 1000;

      const background = ctx.createLinearGradient(0, 0, width, height);
      background.addColorStop(0, '#0f172a');
      background.addColorStop(1, '#1d4ed8');
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);

      for (let i = 0; i < 14; i += 1) {
        const x = ((i / 14) * width + elapsed * width * 0.18) % width;
        ctx.fillStyle = `hsla(${188 + i * 5}, 92%, 68%, 0.22)`;
        ctx.fillRect(x, 0, 3, height);
      }

      ctx.beginPath();
      ctx.arc(width / 2, height / 2, height * 0.26, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 4;
      ctx.stroke();

      const angle = elapsed * Math.PI * 1.6;
      ctx.beginPath();
      ctx.moveTo(width / 2, height / 2);
      ctx.lineTo(
        width / 2 + Math.cos(angle) * height * 0.21,
        height / 2 + Math.sin(angle) * height * 0.21,
      );
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = `650 ${Math.round(height * 0.12)}px system-ui, sans-serif`;
      ctx.fillText(`${elapsed.toFixed(2)}s`, width / 2, height * 0.89);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.66)';
      ctx.font = `550 ${Math.round(height * 0.07)}px system-ui, sans-serif`;
      ctx.fillText('GLOBAL SPEED · DEMO', width / 2, height * 0.17);

      frameHandle = requestAnimationFrame(draw);
    };

    frameHandle = requestAnimationFrame(draw);
    recorder.start(200);
    await new Promise((resolve) => setTimeout(resolve, duration));
    cancelAnimationFrame(frameHandle);
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());

    return new Blob(chunks, { type: mimeType || 'video/webm' });
  }

  async function createDemoVideo(options) {
    const blob = await recordDemoVideo(options);
    return URL.createObjectURL(blob);
  }

  window.DemoVideo = { createDemoVideo, recordDemoVideo };
})();