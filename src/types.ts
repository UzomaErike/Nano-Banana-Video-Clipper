export type VideoSourceType = 'youtube' | 'direct' | 'upload';

export interface VideoChapter {
  title: string;
  startTime: number;
  endTime: number;
}

export interface VideoSource {
  sourceType: VideoSourceType;
  url?: string;
  uploadId?: string;
  youtubeId?: string;
  streamUrl?: string;
  title: string;
  author?: string;
  hostLabel: string;
  duration: number | null;
  thumbnail?: string;
  width?: number;
  height?: number;
  fps?: number;
  fileSize?: number;
  chapters?: VideoChapter[];
  availableHeights?: number[];
  requiresCookiesHint?: boolean;
}

export type ExportResolution = 'source' | '1080' | '720' | '480';
export type ExportMode = 'accurate' | 'fast';
export type YouTubeExportMethod = 'capture' | 'server';

export interface ExportConfig {
  filename: string;
  resolution: ExportResolution;
  mode: ExportMode;
  includeAudio: boolean;
  youtubeMethod: YouTubeExportMethod;
}

export type ExportJobStatus = 'queued' | 'resolving' | 'cutting' | 'complete' | 'error';

export interface ExportJob {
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
  fileSize?: number;
  downloadUrl?: string;
  previewUrl?: string;
  error?: string;
  needsCookies?: boolean;
  cliCommand?: string;
}

export interface SampleVideo {
  id: string;
  title: string;
  subtitle: string;
  durationLabel: string;
  url: string;
  kind: 'direct' | 'youtube';
}
