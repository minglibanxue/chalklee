import JSZip from "jszip";

self.onmessage = async ({ data }: MessageEvent<{ path: string; text: string; date: Date }>) => {
  try {
    const zip = new JSZip();
    zip.file(data.path, data.text, { date: data.date });
    const buffer = await zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
    self.postMessage(buffer, { transfer: [buffer] });
  } catch (error) {
    self.postMessage(String(error));
  }
};
