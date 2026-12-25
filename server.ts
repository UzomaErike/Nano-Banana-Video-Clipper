import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import multer from 'multer';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

type VideoSourceType = 'youtube' | 'direct' | 'upload';
type ExportResolution = 'source' | '1080' | '720' | '480';
type ExportMode = 'accurate' | 'fast';
type ExportJobStatus = 'queued' | 'resolving' | 'cutting' | 'complete' | 'error';

interface VideoChapter {
  title: string;
  startTime: number;
  endTime: number;
}

interface UploadRecord {
  id: string;
  filePath: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: number;
}

interface ExportJobRecord {
  jobId: string;
  status: ExportJobStatus;
  percent: number;
  message: string;
  filename: string;
  sourceTitle: string;
  sourceType: VideoSourceType;
  startTime: number;
  endTime: number;
  duration: number;
  resolution: ExportResolution;
  mode: ExportMode;
  includeAudio: boolean;
  createdAt: number;
  outputPath?: string;
  fileSize?: number;
  error?: string;
  needsCookies?: boolean;
  cliCommand?: string;
}

function resolvePort(): number {
  const argIdx = process.argv.findIndex((a) => a === '--port' || a === '-p');
  if (argIdx !== -1 && process.argv[argIdx + 1]) {
    const parsed = Number(process.argv[argIdx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const eqArg = process.argv.find((a) => a.startsWith('--port='));
  if (eqArg) {
    const parsed = Number(eqArg.split('=')[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (process.env.NODE_ENV === 'production' && process.env.PORT) {
    const parsed = Number(process.env.PORT);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 3000;
}

const PORT = resolvePort();
const WORK_DIR = path.join(os.tmpdir(), 'trimdeck');
const UPLOADS_DIR = path.join(WORK_DIR, 'uploads');
const EXPORTS_DIR = path.join(WORK_DIR, 'exports');
const COOKIES_PATH = path.join(WORK_DIR, 'youtube-cookies.txt');
const MAX_CLIP_SECONDS = 20 * 60; // 20-minute cap per clip

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(EXPORTS_DIR, { recursive: true });

const uploads = new Map<string, UploadRecord>();
const jobs = new Map<string, ExportJobRecord>();

// ---------------------------------------------------------------------------
// Security & URL helpers
// ---------------------------------------------------------------------------

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVersion === 6) {
    if (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:')
    ) {
      return true;
    }
  }
  return false;
}

function validatePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Please enter a valid video URL starting with https:// or http://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS video links are supported.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Local or private network addresses cannot be accessed.');
  }
  return parsed;
}

function extractYouTubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (u.pathname === '/watch') {
        const v = u.searchParams.get('v');
        return v && /^[a-zA-Z0-9_-]{11}$/.test(v) ? v : null;
      }
      const match = u.pathname.match(/^\/(shorts|embed|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (match) return match[2];
    }
    return null;
  } catch {
    return null;
  }
}

function isLikelyDirectVideoUrl(u: URL): boolean {
  return /\.(mp4|m4v|webm|mov|mkv|ogv|ogg|m3u8)(\?|$)/i.test(u.pathname);
}

function sanitizeOutputFilename(raw: string): string {
  const base = raw
    .replace(/\.mp4$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return `${base || 'trimdeck-clip'}.mp4`;
}

function formatSectionTime(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const rem = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${rem
    .toFixed(2)
    .padStart(5, '0')}`;
}

function buildLocalYtDlpCommand(
  url: string,
  startTime: number,
  endTime: number,
  resolution: ExportResolution,
  mode: ExportMode,
  filename: string
): string {
  const formatSelector =
    resolution === 'source'
      ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best'
      : `bestvideo[height<=${resolution}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${resolution}][ext=mp4]/best`;

  const section = `*${formatSectionTime(startTime)}-${formatSectionTime(endTime)}`;
  const keyframeFlag = mode === 'accurate' ? ' --force-keyframes-at-cuts' : '';
  const safeUrl = url.replace(/"/g, '\\"');
  const safeOut = sanitizeOutputFilename(filename).replace(/"/g, '\\"');

  return `yt-dlp --download-sections "${section}"${keyframeFlag} -f "${formatSelector}" --merge-output-format mp4 -o "${safeOut}" "${safeUrl}"`;
}

// ---------------------------------------------------------------------------
// Binary resolution (yt-dlp, ffmpeg, ffprobe)
// ---------------------------------------------------------------------------

let resolvedYtDlpPath: string | null = null;

async function ensureYtDlpBinary(): Promise<string> {
  if (resolvedYtDlpPath && fs.existsSync(resolvedYtDlpPath)) {
    return resolvedYtDlpPath;
  }

  const candidates = [
    path.resolve(process.cwd(), 'node_modules/yt-dlp-exec/bin/yt-dlp'),
    path.join(WORK_DIR, 'yt-dlp'),
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      resolvedYtDlpPath = candidate;
      return candidate;
    }
  }

  // Bootstrap yt-dlp binary into WORK_DIR if postinstall was skipped
  const targetPath = path.join(WORK_DIR, 'yt-dlp');
  const res = await fetch(
    'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux',
    { redirect: 'follow' }
  );
  if (!res.ok) {
    throw new Error(`Could not download yt-dlp binary (HTTP ${res.status}).`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fsp.writeFile(targetPath, buf, { mode: 0o755 });
  resolvedYtDlpPath = targetPath;
  return targetPath;
}

function hasSessionCookies(): boolean {
  try {
    if (!fs.existsSync(COOKIES_PATH)) return false;
    const stat = fs.statSync(COOKIES_PATH);
    return stat.size > 10;
  } catch {
    return false;
  }
}

function countCookieLines(): number {
  if (!hasSessionCookies()) return 0;
  try {
    const content = fs.readFileSync(COOKIES_PATH, 'utf8');
    return content
      .split(/\r?\n/)
      .filter((line) => line.trim() && !line.trim().startsWith('#')).length;
  } catch {
    return 0;
  }
}

function runCommandCapture(
  cmd: string,
  args: string[],
  timeoutMs = 25000
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        proc.kill('SIGKILL');
        reject(new Error('Operation timed out while inspecting video source.'));
      }
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    proc.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ stdout, stderr, code: code ?? 1 });
      }
    });
  });
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw || raw === '0/0') return undefined;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && Number.isFinite(num / den)) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined;
}

async function probeWithFfprobe(input: string): Promise<{
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  fileSize?: number;
  title?: string;
}> {
  const { stdout, stderr, code } = await runCommandCapture(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration,size:format_tags=title:stream=codec_type,width,height,r_frame_rate,avg_frame_rate',
      '-of',
      'json',
      input,
    ],
    20000
  );

  if (code !== 0) {
    throw new Error(stderr.trim() || 'Could not inspect this video stream with ffprobe.');
  }

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; size?: string; tags?: { title?: string } };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      r_frame_rate?: string;
      avg_frame_rate?: string;
    }>;
  };

  const duration = Number.parseFloat(parsed.format?.duration || '0');
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not determine the duration of this video.');
  }

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const sizeVal = parsed.format?.size ? Number(parsed.format.size) : undefined;

  return {
    duration,
    width: videoStream?.width,
    height: videoStream?.height,
    fps: parseFrameRate(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
    fileSize: Number.isFinite(sizeVal) ? sizeVal : undefined,
    title: parsed.format?.tags?.title,
  };
}

function isYouTubeBotError(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('sign in to confirm') ||
    lower.includes('not a bot') ||
    lower.includes('login_required') ||
    lower.includes('cookies-from-browser')
  );
}

async function probeWithYtDlp(url: string): Promise<{
  title: string;
  author?: string;
  duration: number | null;
  thumbnail?: string;
  width?: number;
  height?: number;
  fps?: number;
  chapters?: VideoChapter[];
  availableHeights?: number[];
  directMediaUrl?: string;
}> {
  const bin = await ensureYtDlpBinary();
  const args = ['--dump-single-json', '--no-warnings', '--no-playlist'];
  if (hasSessionCookies()) {
    args.push('--cookies', COOKIES_PATH);
  }
  args.push(url);

  const { stdout, stderr, code } = await runCommandCapture(bin, args, 28000);
  if (code !== 0 || !stdout.trim()) {
    const err = new Error(stderr.trim() || 'yt-dlp failed to inspect this URL.');
    (err as Error & { isBotBlock?: boolean }).isBotBlock = isYouTubeBotError(stderr);
    throw err;
  }

  const data = JSON.parse(stdout) as {
    title?: string;
    uploader?: string;
    channel?: string;
    duration?: number;
    thumbnail?: string;
    width?: number;
    height?: number;
    fps?: number;
    url?: string;
    chapters?: Array<{ title?: string; start_time?: number; end_time?: number }>;
    formats?: Array<{ height?: number; vcodec?: string; acodec?: string; ext?: string; url?: string }>;
  };

  const heights = Array.from(
    new Set(
      (data.formats || [])
        .map((f) => f.height)
        .filter((h): h is number => typeof h === 'number' && h >= 240 && h <= 2160)
    )
  ).sort((a, b) => b - a);

  const chapters: VideoChapter[] = (data.chapters || [])
    .filter(
      (c) =>
        typeof c.start_time === 'number' &&
        typeof c.end_time === 'number' &&
        c.end_time > c.start_time
    )
    .map((c, idx) => ({
      title: c.title?.trim() || `Chapter ${idx + 1}`,
      startTime: c.start_time as number,
      endTime: c.end_time as number,
    }));

  // Pick a progressive MP4 stream if available for direct non-YouTube preview
  const progressiveMp4 = (data.formats || []).find(
    (f) => f.ext === 'mp4' && f.vcodec && f.vcodec !== 'none' && f.acodec && f.acodec !== 'none' && f.url
  );

  return {
    title: data.title || 'Untitled Video',
    author: data.channel || data.uploader,
    duration: typeof data.duration === 'number' && data.duration > 0 ? data.duration : null,
    thumbnail: data.thumbnail,
    width: data.width,
    height: data.height,
    fps: data.fps,
    chapters: chapters.length > 0 ? chapters : undefined,
    availableHeights: heights.length > 0 ? heights : undefined,
    directMediaUrl: progressiveMp4?.url || data.url,
  };
}

// ---------------------------------------------------------------------------
// Export execution engine (ffmpeg + yt-dlp)
// ---------------------------------------------------------------------------

function serializeJob(job: ExportJobRecord) {
  return {
    jobId: job.jobId,
    status: job.status,
    percent: job.percent,
    message: job.message,
    filename: job.filename,
    sourceTitle: job.sourceTitle,
    sourceType: job.sourceType,
    startTime: job.startTime,
    endTime: job.endTime,
    duration: job.duration,
    resolution: job.resolution,
    mode: job.mode,
    includeAudio: job.includeAudio,
    createdAt: job.createdAt,
    fileSize: job.fileSize,
    downloadUrl: job.status === 'complete' ? `/api/downloads/${job.jobId}` : undefined,
    previewUrl: job.status === 'complete' ? `/api/downloads/${job.jobId}?inline=1` : undefined,
    error: job.error,
    needsCookies: job.needsCookies,
    cliCommand: job.cliCommand,
  };
}

async function runFfmpegClip(
  job: ExportJobRecord,
  inputSource: string,
  outputPath: string
): Promise<void> {
  const clipDuration = Math.max(0.1, job.endTime - job.startTime);
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1'];

  if (job.mode === 'fast' && job.resolution === 'source') {
    args.push(
      '-ss',
      job.startTime.toFixed(3),
      '-i',
      inputSource,
      '-t',
      clipDuration.toFixed(3),
      '-c:v',
      'copy'
    );
    if (job.includeAudio) {
      args.push('-c:a', 'copy');
    } else {
      args.push('-an');
    }
    args.push('-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', outputPath);
  } else {
    // Frame-accurate hybrid seek: fast keyframe seek up to 2s before startTime, then exact decode trim
    const preSeek = Math.max(0, job.startTime - 2);
    const fineSeek = job.startTime - preSeek;

    if (preSeek > 0) {
      args.push('-ss', preSeek.toFixed(3));
    }
    args.push('-i', inputSource);
    if (fineSeek > 0.001) {
      args.push('-ss', fineSeek.toFixed(3));
    }
    args.push('-t', clipDuration.toFixed(3));

    if (job.resolution !== 'source') {
      const targetHeight = Number(job.resolution);
      args.push('-vf', `scale=-2:'min(${targetHeight},ih)'`);
    }

    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p'
    );

    if (job.includeAudio) {
      args.push('-c:a', 'aac', '-b:a', '160k');
    } else {
      args.push('-an');
    }

    args.push('-movflags', '+faststart', outputPath);
  }

  job.status = 'cutting';
  job.message =
    job.mode === 'fast' && job.resolution === 'source'
      ? 'Remuxing selected segment...'
      : 'Encoding frame-accurate MP4...';
  job.percent = 8;

  await new Promise<void>((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const match = text.match(/out_time_us=(\d+)/);
      if (match) {
        const outSeconds = Number(match[1]) / 1_000_000;
        const pct = Math.min(97, Math.max(8, Math.round((outSeconds / clipDuration) * 95)));
        job.percent = pct;
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath)) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `FFmpeg exited with status ${code}`));
      }
    });
  });
}

async function runYtDlpClip(job: ExportJobRecord, url: string, outputPath: string): Promise<void> {
  const bin = await ensureYtDlpBinary();
  job.status = 'resolving';
  job.percent = 10;
  job.message = 'Resolving video stream...';

  const formatSelector =
    job.resolution === 'source'
      ? 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best'
      : `bestvideo[height<=${job.resolution}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${job.resolution}][ext=mp4]/best`;

  const section = `*${formatSectionTime(job.startTime)}-${formatSectionTime(job.endTime)}`;
  const tempRawPath = outputPath.replace(/\.mp4$/, '.raw.mp4');

  const args = [
    '--no-playlist',
    '--newline',
    '--ffmpeg-location',
    '/usr/bin/ffmpeg',
    '--download-sections',
    section,
    '-f',
    formatSelector,
    '--merge-output-format',
    'mp4',
    '-o',
    tempRawPath,
  ];

  if (job.mode === 'accurate') {
    args.push('--force-keyframes-at-cuts');
  }
  if (hasSessionCookies()) {
    args.push('--cookies', COOKIES_PATH);
  }
  args.push(url);

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';

    const handleOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      if (text.includes('[download]')) {
        job.status = 'cutting';
        job.message = 'Downloading & trimming clip segment...';
        const pctMatch = text.match(/(\d+(?:\.\d+)?)%/);
        if (pctMatch) {
          const rawPct = Number.parseFloat(pctMatch[1]);
          job.percent = Math.min(92, Math.max(15, Math.round(15 + rawPct * 0.77)));
        }
      } else if (text.includes('[Merger]') || text.includes('[ffmpeg]')) {
        job.status = 'cutting';
        job.message = 'Finalizing MP4 container...';
        job.percent = 94;
      }
    };

    proc.stdout.on('data', handleOutput);
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      handleOutput(chunk);
    });

    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0 && fs.existsSync(tempRawPath)) {
        resolve();
      } else {
        const err = new Error(stderr.trim() || `yt-dlp exited with code ${code}`);
        (err as Error & { isBotBlock?: boolean }).isBotBlock = isYouTubeBotError(stderr);
        reject(err);
      }
    });
  });

  // If user requested muted clip or faststart polish, finalize with ffmpeg
  if (!job.includeAudio) {
    job.message = 'Removing audio track...';
    job.percent = 96;
    const { code, stderr } = await runCommandCapture(
      'ffmpeg',
      ['-y', '-i', tempRawPath, '-c:v', 'copy', '-an', '-movflags', '+faststart', outputPath],
      60000
    );
    await fsp.rm(tempRawPath, { force: true });
    if (code !== 0) {
      throw new Error(stderr.trim() || 'Failed to strip audio from MP4.');
    }
  } else {
    await fsp.rename(tempRawPath, outputPath);
  }
}

async function processExportJob(
  job: ExportJobRecord,
  params: { url?: string; uploadId?: string }
): Promise<void> {
  const outputPath = path.join(EXPORTS_DIR, `${job.jobId}.mp4`);
  try {
    if (job.sourceType === 'upload') {
      const rec = params.uploadId ? uploads.get(params.uploadId) : undefined;
      if (!rec || !fs.existsSync(rec.filePath)) {
        throw new Error('The uploaded source file is no longer available. Please upload it again.');
      }
      await runFfmpegClip(job, rec.filePath, outputPath);
    } else if (job.sourceType === 'direct' && params.url) {
      const validUrl = validatePublicUrl(params.url);
      await runFfmpegClip(job, validUrl.toString(), outputPath);
    } else if (params.url) {
      const validUrl = validatePublicUrl(params.url);
      job.cliCommand = buildLocalYtDlpCommand(
        validUrl.toString(),
        job.startTime,
        job.endTime,
        job.resolution,
        job.mode,
        job.filename
      );
      await runYtDlpClip(job, validUrl.toString(), outputPath);
    } else {
      throw new Error('Missing video source for export.');
    }

    const stat = await fsp.stat(outputPath);
    job.outputPath = outputPath;
    job.fileSize = stat.size;
    job.percent = 100;
    job.status = 'complete';
    job.message = 'MP4 clip ready to download';
  } catch (err) {
    const errorObj = err as Error & { isBotBlock?: boolean };
    await fsp.rm(outputPath, { force: true }).catch(() => {});
    job.status = 'error';
    if (errorObj.isBotBlock) {
      job.needsCookies = true;
      job.message = 'YouTube requested verification from this cloud server IP';
      job.error =
        'YouTube blocks anonymous downloads from cloud datacenter IPs. Attach a YouTube cookies.txt file for this session and retry, or run the pre-filled yt-dlp command on your machine.';
    } else {
      job.message = 'Export failed';
      job.error = errorObj.message || 'An unexpected error occurred while exporting the MP4.';
    }
  }
}

// Periodic temp cleanup (remove files older than 2 hours)
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, rec] of uploads.entries()) {
    if (rec.createdAt < cutoff) {
      fsp.rm(rec.filePath, { force: true }).catch(() => {});
      uploads.delete(id);
    }
  }
  for (const [id, job] of jobs.entries()) {
    if (job.createdAt < cutoff && (job.status === 'complete' || job.status === 'error')) {
      if (job.outputPath) {
        fsp.rm(job.outputPath, { force: true }).catch(() => {});
      }
      jobs.delete(id);
    }
  }
}, 15 * 60 * 1000).unref();

// ---------------------------------------------------------------------------
// Express App & API Routes
// ---------------------------------------------------------------------------

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const uploadMiddleware = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
      filename: (_req, file, cb) => {
        const id = crypto.randomUUID();
        const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
        cb(null, `${id}${ext}`);
      },
    }),
    limits: { fileSize: 250 * 1024 * 1024 },
  });

  // 1. Probe URL (YouTube, direct MP4/WebM/HLS, or other video links)
  app.post('/api/probe', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'Please paste a video link to inspect.' });
        return;
      }

      const parsedUrl = validatePublicUrl(rawUrl);
      const ytId = extractYouTubeId(parsedUrl.toString());

      // Case A: YouTube Link
      if (ytId) {
        try {
          const meta = await probeWithYtDlp(parsedUrl.toString());
          res.json({
            sourceType: 'youtube',
            url: parsedUrl.toString(),
            youtubeId: ytId,
            title: meta.title,
            author: meta.author,
            hostLabel: 'YouTube',
            duration: meta.duration,
            thumbnail: meta.thumbnail || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
            width: meta.width,
            height: meta.height,
            fps: meta.fps,
            chapters: meta.chapters,
            availableHeights: meta.availableHeights,
            requiresCookiesHint: false,
          });
          return;
        } catch (err) {
          const isBotBlock = Boolean((err as Error & { isBotBlock?: boolean }).isBotBlock);
          // Fallback to official YouTube oEmbed so the user can immediately preview & scrub
          const oembedRes = await fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(
              `https://www.youtube.com/watch?v=${ytId}`
            )}&format=json`
          );

          if (!oembedRes.ok) {
            res.status(400).json({
              error: 'Could not load this YouTube video. Verify the link is public and playable.',
            });
            return;
          }

          const oembed = (await oembedRes.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
          };

          res.json({
            sourceType: 'youtube',
            url: `https://www.youtube.com/watch?v=${ytId}`,
            youtubeId: ytId,
            title: oembed.title || 'YouTube Video',
            author: oembed.author_name,
            hostLabel: 'YouTube',
            duration: null, // Populated live from YouTube IFrame Player API
            thumbnail: oembed.thumbnail_url || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
            availableHeights: [1080, 720, 480],
            requiresCookiesHint: isBotBlock && !hasSessionCookies(),
          });
          return;
        }
      }

      // Case B: Direct video file URL (.mp4, .webm, .mov, .m3u8, or video/* content type)
      let directVideo = isLikelyDirectVideoUrl(parsedUrl);
      if (!directVideo) {
        try {
          const headRes = await fetch(parsedUrl.toString(), {
            method: 'HEAD',
            redirect: 'follow',
            signal: AbortSignal.timeout(6000),
          });
          const ct = headRes.headers.get('content-type') || '';
          if (ct.startsWith('video/') || ct.includes('mpegurl')) {
            directVideo = true;
          }
        } catch {
          // Proceed to yt-dlp fallback
        }
      }

      if (directVideo) {
        const probed = await probeWithFfprobe(parsedUrl.toString());
        const pathNamePart = decodeURIComponent(
          parsedUrl.pathname.split('/').filter(Boolean).pop() || 'Video'
        ).replace(/\.[^.]+$/, '');

        res.json({
          sourceType: 'direct',
          url: parsedUrl.toString(),
          streamUrl: `/api/proxy?url=${encodeURIComponent(parsedUrl.toString())}`,
          title: probed.title || pathNamePart.replace(/[_-]+/g, ' '),
          hostLabel: parsedUrl.hostname.replace(/^www\./, ''),
          duration: probed.duration,
          width: probed.width,
          height: probed.height,
          fps: probed.fps,
          fileSize: probed.fileSize,
          availableHeights: probed.height ? [probed.height] : undefined,
        });
        return;
      }

      // Case C: Other supported video pages via yt-dlp (Vimeo, Archive.org, etc.)
      const meta = await probeWithYtDlp(parsedUrl.toString());
      res.json({
        sourceType: meta.directMediaUrl ? 'direct' : 'youtube',
        url: parsedUrl.toString(),
        streamUrl: meta.directMediaUrl
          ? `/api/proxy?url=${encodeURIComponent(meta.directMediaUrl)}`
          : undefined,
        title: meta.title,
        author: meta.author,
        hostLabel: parsedUrl.hostname.replace(/^www\./, ''),
        duration: meta.duration,
        thumbnail: meta.thumbnail,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        chapters: meta.chapters,
        availableHeights: meta.availableHeights,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to inspect video URL.';
      res.status(400).json({ error: msg });
    }
  });

  // 2. Local video upload
  app.post('/api/upload', uploadMiddleware.single('file'), async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No video file received.' });
        return;
      }

      const id = path.parse(file.filename).name;
      const probed = await probeWithFfprobe(file.path);

      const record: UploadRecord = {
        id,
        filePath: file.path,
        originalName: file.originalname,
        mimeType: file.mimetype || 'video/mp4',
        size: file.size,
        createdAt: Date.now(),
      };
      uploads.set(id, record);

      res.json({
        sourceType: 'upload',
        uploadId: id,
        streamUrl: `/api/uploads/${id}`,
        title: probed.title || file.originalname.replace(/\.[^.]+$/, ''),
        hostLabel: 'Local file',
        duration: probed.duration,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        fileSize: file.size,
        availableHeights: probed.height ? [probed.height] : undefined,
      });
    } catch (err) {
      if (req.file?.path) {
        await fsp.rm(req.file.path, { force: true }).catch(() => {});
      }
      const msg = err instanceof Error ? err.message : 'Could not read uploaded video file.';
      res.status(400).json({ error: msg });
    }
  });

  // 3. Stream uploaded video with HTTP Range support
  app.get('/api/uploads/:id', (req: Request, res: Response) => {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const record = uploads.get(id);
    if (!record || !fs.existsSync(record.filePath)) {
      res.status(404).json({ error: 'Uploaded video not found.' });
      return;
    }

    const stat = fs.statSync(record.filePath);
    const total = stat.size;
    const range = req.headers.range;

    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      const start = match?.[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match?.[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
      if (start >= total || start > end) {
        res.status(416).set('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': record.mimeType || 'video/mp4',
      });
      fs.createReadStream(record.filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': total,
        'Content-Type': record.mimeType || 'video/mp4',
      });
      fs.createReadStream(record.filePath).pipe(res);
    }
  });

  // 4. Safe Range-enabled stream proxy for direct remote MP4/WebM URLs (avoids CORS issues in <video>)
  app.get('/api/proxy', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const validUrl = validatePublicUrl(rawUrl);

      const upstreamHeaders: Record<string, string> = {
        'User-Agent': 'TrimDeck/1.0',
      };
      if (typeof req.headers.range === 'string') {
        upstreamHeaders.Range = req.headers.range;
      }

      const upstream = await fetch(validUrl.toString(), {
        headers: upstreamHeaders,
        redirect: 'follow',
      });

      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).json({ error: `Remote video returned HTTP ${upstream.status}.` });
        return;
      }

      res.status(upstream.status);
      const passHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
      for (const h of passHeaders) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }

      if (upstream.body) {
        Readable.fromWeb(upstream.body as unknown as WebReadableStream).pipe(res);
      } else {
        res.end();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to stream remote video.';
      if (!res.headersSent) {
        res.status(400).json({ error: msg });
      }
    }
  });

  // 5. Optional YouTube session cookies (for cloud datacenter IP verification)
  app.get('/api/cookies/status', (_req: Request, res: Response) => {
    res.json({
      configured: hasSessionCookies(),
      cookieCount: countCookieLines(),
    });
  });

  app.post('/api/cookies', async (req: Request, res: Response) => {
    try {
      const raw: string = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      if (!raw || raw.length < 20) {
        res.status(400).json({ error: 'Please paste or upload a valid Netscape cookies.txt file.' });
        return;
      }

      const lines = raw
        .split(/\r?\n/)
        .filter((l: string) => l.trim() && !l.trim().startsWith('#'));
      if (lines.length === 0) {
        res.status(400).json({ error: 'No cookie entries were found in the provided file.' });
        return;
      }

      await fsp.writeFile(COOKIES_PATH, `${raw}\n`, { mode: 0o600 });
      res.json({
        configured: true,
        cookieCount: lines.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not store session cookies.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/cookies', async (_req: Request, res: Response) => {
    await fsp.rm(COOKIES_PATH, { force: true }).catch(() => {});
    res.json({ configured: false, cookieCount: 0 });
  });

  // 6. Start MP4 Export Job
  app.post('/api/export', (req: Request, res: Response) => {
    try {
      const body = req.body as {
        sourceType?: VideoSourceType;
        url?: string;
        uploadId?: string;
        sourceTitle?: string;
        startTime?: number;
        endTime?: number;
        filename?: string;
        resolution?: ExportResolution;
        mode?: ExportMode;
        includeAudio?: boolean;
      };

      const sourceType = body.sourceType;
      if (sourceType !== 'youtube' && sourceType !== 'direct' && sourceType !== 'upload') {
        res.status(400).json({ error: 'Invalid video source type.' });
        return;
      }

      const startTime = Number(body.startTime);
      const endTime = Number(body.endTime);
      if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0 || endTime <= startTime) {
        res.status(400).json({ error: 'End time must be greater than start time.' });
        return;
      }

      const clipDuration = endTime - startTime;
      if (clipDuration < 0.2) {
        res.status(400).json({ error: 'Selected clip must be at least 0.2 seconds long.' });
        return;
      }
      if (clipDuration > MAX_CLIP_SECONDS) {
        res.status(400).json({ error: 'Maximum single clip export length is 20 minutes.' });
        return;
      }

      if (sourceType !== 'upload') {
        if (!body.url) {
          res.status(400).json({ error: 'Missing video URL.' });
          return;
        }
        validatePublicUrl(body.url);
      } else if (!body.uploadId || !uploads.has(body.uploadId)) {
        res.status(400).json({ error: 'Uploaded video was not found.' });
        return;
      }

      const resolution: ExportResolution =
        body.resolution === '1080' || body.resolution === '720' || body.resolution === '480'
          ? body.resolution
          : 'source';
      const mode: ExportMode = body.mode === 'fast' ? 'fast' : 'accurate';
      const includeAudio = body.includeAudio !== false;

      const jobId = crypto.randomUUID();
      const filename = sanitizeOutputFilename(body.filename || body.sourceTitle || 'clip');

      const job: ExportJobRecord = {
        jobId,
        status: 'queued',
        percent: 2,
        message: 'Preparing export...',
        filename,
        sourceTitle: body.sourceTitle || 'Video',
        sourceType,
        startTime,
        endTime,
        duration: clipDuration,
        resolution,
        mode,
        includeAudio,
        createdAt: Date.now(),
      };

      jobs.set(jobId, job);

      // Kick off export asynchronously
      void processExportJob(job, { url: body.url, uploadId: body.uploadId });

      res.status(202).json(serializeJob(job));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start export.';
      res.status(400).json({ error: msg });
    }
  });

  // 6b. Transcode & Crop Browser-Captured Clip into H.264/AAC MP4
  app.post(
    '/api/transcode-capture',
    uploadMiddleware.single('file'),
    async (req: Request, res: Response) => {
      const uploadedPath = req.file?.path;
      const jobId = crypto.randomUUID();
      const outputPath = path.join(EXPORTS_DIR, `${jobId}.mp4`);

      try {
        if (!uploadedPath || !fs.existsSync(uploadedPath)) {
          res.status(400).json({ error: 'No captured video data was received.' });
          return;
        }

        const body = req.body as Record<string, string | undefined>;
        const startTime = Math.max(0, Number.parseFloat(body.startTime || '0') || 0);
        const endTime = Math.max(startTime + 0.2, Number.parseFloat(body.endTime || '0') || startTime + 1);
        const targetDuration = Math.min(MAX_CLIP_SECONDS, Math.max(0.2, endTime - startTime));
        const sourceTitle = body.sourceTitle || 'YouTube Clip';
        const filename = sanitizeOutputFilename(body.filename || sourceTitle);
        const resolution: ExportResolution =
          body.resolution === '1080' || body.resolution === '720' || body.resolution === '480'
            ? body.resolution
            : 'source';
        const includeAudio = body.includeAudio !== 'false';
        const alreadyCropped = body.alreadyCropped === 'true';

        const cropX = Number.parseFloat(body.cropX || '0');
        const cropY = Number.parseFloat(body.cropY || '0');
        const cropW = Number.parseFloat(body.cropW || '1');
        const cropH = Number.parseFloat(body.cropH || '1');

        const filters: string[] = [];
        if (
          !alreadyCropped &&
          Number.isFinite(cropX) &&
          Number.isFinite(cropY) &&
          Number.isFinite(cropW) &&
          Number.isFinite(cropH) &&
          cropW > 0.05 &&
          cropH > 0.05 &&
          cropW <= 1 &&
          cropH <= 1
        ) {
          const rx = Math.max(0, Math.min(0.95, cropX)).toFixed(6);
          const ry = Math.max(0, Math.min(0.95, cropY)).toFixed(6);
          const rw = Math.max(0.05, Math.min(1 - Number(rx), cropW)).toFixed(6);
          const rh = Math.max(0.05, Math.min(1 - Number(ry), cropH)).toFixed(6);
          filters.push(
            `crop=trunc(iw*${rw}/2)*2:trunc(ih*${rh}/2)*2:trunc(iw*${rx}/2)*2:trunc(ih*${ry}/2)*2`
          );
        }

        if (resolution !== 'source') {
          const targetHeight = Number(resolution);
          filters.push(`scale=-2:'min(${targetHeight},ih)'`);
        } else {
          filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
        }

        const ffmpegArgs: string[] = [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          uploadedPath,
          '-t',
          (targetDuration + 0.5).toFixed(3),
          '-vf',
          filters.join(','),
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '19',
          '-pix_fmt',
          'yuv420p',
        ];

        if (includeAudio) {
          ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k');
        } else {
          ffmpegArgs.push('-an');
        }
        ffmpegArgs.push('-movflags', '+faststart', outputPath);

        const { code, stderr } = await runCommandCapture('ffmpeg', ffmpegArgs, 120000);
        if (code !== 0 || !fs.existsSync(outputPath)) {
          throw new Error(stderr.trim() || 'FFmpeg could not convert the recorded clip to MP4.');
        }

        const stat = await fsp.stat(outputPath);
        let actualDuration = targetDuration;
        try {
          const probed = await probeWithFfprobe(outputPath);
          if (probed.duration > 0) actualDuration = probed.duration;
        } catch {
          // keep targetDuration fallback
        }

        const job: ExportJobRecord = {
          jobId,
          status: 'complete',
          percent: 100,
          message: 'MP4 clip ready to download',
          filename,
          sourceTitle,
          sourceType: 'youtube',
          startTime,
          endTime: startTime + actualDuration,
          duration: actualDuration,
          resolution,
          mode: 'accurate',
          includeAudio,
          createdAt: Date.now(),
          outputPath,
          fileSize: stat.size,
        };

        jobs.set(jobId, job);
        res.status(200).json(serializeJob(job));
      } catch (err) {
        await fsp.rm(outputPath, { force: true }).catch(() => {});
        const msg = err instanceof Error ? err.message : 'Failed to convert recorded clip to MP4.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedPath) {
          await fsp.rm(uploadedPath, { force: true }).catch(() => {});
        }
      }
    }
  );

  // 7. Poll Job Status & List Session Exports
  app.get('/api/export/:jobId', (req: Request, res: Response) => {
    const jobId = Array.isArray(req.params.jobId) ? req.params.jobId[0] : req.params.jobId;
    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Export job not found.' });
      return;
    }
    res.json(serializeJob(job));
  });

  app.get('/api/exports', (_req: Request, res: Response) => {
    const list = Array.from(jobs.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(serializeJob);
    res.json({ exports: list });
  });

  // 8. Download or Inline-Preview Completed MP4
  app.get('/api/downloads/:jobId', (req: Request, res: Response) => {
    const jobId = Array.isArray(req.params.jobId) ? req.params.jobId[0] : req.params.jobId;
    const job = jobs.get(jobId);
    if (!job || job.status !== 'complete' || !job.outputPath || !fs.existsSync(job.outputPath)) {
      res.status(404).json({ error: 'Exported MP4 file not found.' });
      return;
    }

    const stat = fs.statSync(job.outputPath);
    const total = stat.size;
    const isInline = req.query.inline === '1';
    const disposition = isInline
      ? `inline; filename="${job.filename}"`
      : `attachment; filename="${job.filename}"`;

    const range = req.headers.range;
    if (range) {
      const match = range.match(/bytes=(\d*)-(\d*)/);
      const start = match?.[1] ? Number.parseInt(match[1], 10) : 0;
      const end = match?.[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
      if (start >= total || start > end) {
        res.status(416).set('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'video/mp4',
        'Content-Disposition': disposition,
      });
      fs.createReadStream(job.outputPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Length': total,
        'Content-Type': 'video/mp4',
        'Content-Disposition': disposition,
      });
      fs.createReadStream(job.outputPath).pipe(res);
    }
  });

  app.delete('/api/downloads/:jobId', async (req: Request, res: Response) => {
    const jobId = Array.isArray(req.params.jobId) ? req.params.jobId[0] : req.params.jobId;
    const job = jobs.get(jobId);
    if (job?.outputPath) {
      await fsp.rm(job.outputPath, { force: true }).catch(() => {});
    }
    jobs.delete(jobId);
    res.json({ deleted: true });
  });

  // Explicit PWA asset routes for Android Chrome installability checks
  const publicOrDistFile = (name: string) => {
    const distPath = path.resolve(process.cwd(), 'dist', name);
    const pubPath = path.resolve(process.cwd(), 'public', name);
    return process.env.NODE_ENV === 'production' && fs.existsSync(distPath) ? distPath : pubPath;
  };

  app.get('/manifest.webmanifest', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(publicOrDistFile('manifest.webmanifest'));
  });

  app.get('/sw.js', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(publicOrDistFile('sw.js'));
  });

  // Frontend serving (Vite dev middleware or static dist build)
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.use(express.static(path.resolve(process.cwd(), 'public')));
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : undefined,
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TrimDeck server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start TrimDeck server:', err);
  process.exit(1);
});
