import type { Command, Cue, Track } from "../shared/protocol.ts";
import { fileName, type Video } from "./bazarr.ts";
import type { Source } from "./cards/clip.ts";
import { parseVtt } from "./vtt.ts";

export const TICKS_PER_MS = 10_000;

/** The parts of Jellyfin's session object that Yokome reads. */
export interface JellyfinSession {
  Id: string;
  Client?: string;
  DeviceName?: string;
  ApplicationVersion?: string;
  SupportsRemoteControl?: boolean;
  LastActivityDate: string;
  LastPlaybackCheckIn: string;
  PlayState?: { PositionTicks?: number; IsPaused?: boolean; MediaSourceId?: string };
  NowPlayingItem?: {
    Id: string;
    Name?: string;
    SeriesId?: string;
    SeriesName?: string;
    ParentIndexNumber?: number;
    IndexNumber?: number;
    ProductionYear?: number;
    MediaType?: string;
  };
}

interface MediaStream {
  Index: number;
  Type: string;
  Codec?: string;
  Language?: string;
  Title?: string;
  IsExternal?: boolean;
  IsDefault?: boolean;
  IsForced?: boolean;
  IsTextSubtitleStream?: boolean;
}

interface ItemsResponse {
  Items: { Id: string; MediaSources?: { Id: string; Size?: number; MediaStreams?: MediaStream[] }[] }[];
  TotalRecordCount: number;
}

/** A video whose Japanese subtitles are inside its file. */
export interface LibraryVideo {
  /** Changes when the file is replaced. */
  key: string;
  itemId: string;
  mediaSourceId: string;
  track: number;
}

const JAPANESE = new Set(["jpn", "ja", "jp"]);
/** Titles of tracks tagged Japanese that are unlikely to be the dialogue. */
const NOT_DIALOGUE = /sign|song|karaoke|commentary|english|\beng\b|forced/i;

export function toTracks(streams: MediaStream[]): Track[] {
  const subtitles = streams.filter((stream) => stream.Type === "Subtitle");
  const japanese = subtitles.filter(
    (stream) => stream.IsTextSubtitleStream && JAPANESE.has(stream.Language?.toLowerCase() ?? ""),
  );
  const dialogue = japanese.filter(
    (stream) => !stream.IsForced && !NOT_DIALOGUE.test(stream.Title ?? ""),
  );
  const suggested = dialogue[0]?.Index;

  return subtitles.map((stream) => ({
    index: stream.Index,
    language: stream.Language ?? null,
    title: stream.Title ?? "",
    codec: stream.Codec ?? "",
    external: stream.IsExternal ?? false,
    text: stream.IsTextSubtitleStream ?? false,
    suggested: stream.Index === suggested,
  }));
}

/** Counts only the audio inside the file, as ffmpeg does. */
export function japaneseAudio(streams: MediaStream[]): number {
  const audio = streams.filter((stream) => stream.Type === "Audio" && !stream.IsExternal);
  const japanese = audio.findIndex((stream) => JAPANESE.has(stream.Language?.toLowerCase() ?? ""));
  return Math.max(japanese >= 0 ? japanese : audio.findIndex((stream) => stream.IsDefault), 0);
}

export class Jellyfin {
  readonly #baseUrl: string;
  readonly #headers: Record<string, string>;

  constructor(baseUrl: string, apiKey: string) {
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    this.#headers = {
      Authorization: `MediaBrowser Client="Yokome", Device="Yokome", DeviceId="yokome", Version="0.1.0", Token="${apiKey}"`,
    };
  }

  async sessions(): Promise<JellyfinSession[]> {
    return (await this.#get("/Sessions", 5_000)).json() as Promise<JellyfinSession[]>;
  }

  async tracks(itemId: string, mediaSourceId: string): Promise<Track[]> {
    return toTracks(await this.#streams(itemId, mediaSourceId));
  }

  /** The original file, for cutting clips, and which of its audio tracks is Japanese. */
  async media(itemId: string, mediaSourceId: string): Promise<{ source: Source; audioTrack: number }> {
    const query = new URLSearchParams({ static: "true", mediaSourceId });
    return {
      source: { url: `${this.#baseUrl}/Videos/${encodeURIComponent(itemId)}/stream?${query}`, headers: this.#headers },
      audioTrack: japaneseAudio(await this.#streams(itemId, mediaSourceId)),
    };
  }

  async #streams(itemId: string, mediaSourceId: string): Promise<MediaStream[]> {
    const query = new URLSearchParams({ ids: itemId, fields: "MediaSources" });
    const body = (await (await this.#get(`/Items?${query}`, 15_000)).json()) as ItemsResponse;
    const sources = body.Items[0]?.MediaSources ?? [];
    const source = sources.find((candidate) => candidate.Id === mediaSourceId) ?? sources[0];
    return source?.MediaStreams ?? [];
  }

  /** What identifies a video to other programs. */
  async identify(itemId: string): Promise<Video | null> {
    type Item = {
      Type?: string;
      Path?: string;
      SeriesId?: string;
      ParentIndexNumber?: number;
      IndexNumber?: number;
      ProviderIds?: { Tvdb?: string; Imdb?: string };
    };
    const item = async (id: string) => {
      const query = new URLSearchParams({ ids: id, fields: "Path,ProviderIds" });
      return ((await (await this.#get(`/Items?${query}`, 15_000)).json()) as { Items: Item[] }).Items[0];
    };
    const video = await item(itemId);
    if (!video?.Path) return null;
    const episode =
      video.Type === "Episode" && video.ParentIndexNumber != null && video.IndexNumber != null
        ? { season: video.ParentIndexNumber, number: video.IndexNumber }
        : undefined;
    const ids = (episode && video.SeriesId ? await item(video.SeriesId) : video)?.ProviderIds;
    return { file: fileName(video.Path), episode, tvdbId: Number(ids?.Tvdb) || undefined, imdbId: ids?.Imdb };
  }

  /** Has Jellyfin look for new files beside a video. It does so in its own time. */
  async rescan(itemId: string): Promise<void> {
    await this.#request(`/Items/${encodeURIComponent(itemId)}/Refresh?metadataRefreshMode=Default`, 15_000, "POST");
  }

  /** The first request for an embedded track reads the whole file, so allow minutes. */
  async cues(itemId: string, mediaSourceId: string, index: number): Promise<Cue[]> {
    const path = ["Videos", itemId, mediaSourceId, "Subtitles", String(index), "Stream.vtt"]
      .map(encodeURIComponent)
      .join("/");
    return parseVtt(await (await this.#get(`/${path}`, 10 * 60_000)).text());
  }

  async nextEpisode(seriesId: string, itemId: string): Promise<{ itemId: string; mediaSourceId: string } | null> {
    const query = new URLSearchParams({ startItemId: itemId, limit: "2", isMissing: "false", fields: "MediaSources" });
    const response = await this.#get(`/Shows/${encodeURIComponent(seriesId)}/Episodes?${query}`, 15_000);
    const next = ((await response.json()) as ItemsResponse).Items.find(({ Id }) => Id !== itemId);
    return next ? { itemId: next.Id, mediaSourceId: next.MediaSources?.[0]?.Id ?? next.Id } : null;
  }

  /** One page of all episodes and films, with those that hold Japanese subtitles. */
  async library(start: number, limit: number): Promise<{ total: number; videos: LibraryVideo[] }> {
    const query = new URLSearchParams({
      recursive: "true",
      includeItemTypes: "Episode,Movie",
      isMissing: "false",
      fields: "MediaSources",
      sortBy: "DateCreated",
      sortOrder: "Descending",
      startIndex: String(start),
      limit: String(limit),
    });
    const body = (await (await this.#get(`/Items?${query}`, 60_000)).json()) as ItemsResponse;
    const videos = body.Items.flatMap(({ Id: itemId, MediaSources: sources = [] }) =>
      sources.flatMap((source) => {
        const track = toTracks(source.MediaStreams ?? []).find(({ suggested }) => suggested);
        if (!track || track.external) return [];
        return [{ key: `${source.Id}/${source.Size ?? 0}`, itemId, mediaSourceId: source.Id, track: track.index }];
      }),
    );
    return { total: body.TotalRecordCount, videos };
  }

  /** The still of an episode or the poster of a film. */
  async image(itemId: string): Promise<{ type: string; data: ArrayBuffer } | null> {
    const response = await fetch(
      `${this.#baseUrl}/Items/${encodeURIComponent(itemId)}/Images/Primary?maxWidth=1280&quality=85`,
      { headers: this.#headers, signal: AbortSignal.timeout(10_000) },
    );
    const type = response.headers.get("Content-Type") ?? "";
    if (!response.ok || !/^image\/(jpeg|png|webp|avif)$/.test(type)) return null;
    return { type, data: await response.arrayBuffer() };
  }

  async control(sessionId: string, command: Command): Promise<void> {
    const name = { pause: "Pause", play: "Unpause", seek: "Seek" }[command.action];
    const query =
      command.action === "seek"
        ? `?seekPositionTicks=${Math.round(command.positionMs) * TICKS_PER_MS}`
        : "";
    await this.#request(
      `/Sessions/${encodeURIComponent(sessionId)}/Playing/${name}${query}`,
      5_000,
      "POST",
    );
  }

  #get(path: string, timeoutMs: number): Promise<Response> {
    return this.#request(path, timeoutMs, "GET");
  }

  async #request(path: string, timeoutMs: number, method: "GET" | "POST"): Promise<Response> {
    const response = await fetch(this.#baseUrl + path, {
      method,
      headers: this.#headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`Jellyfin answered ${response.status} for ${path.split("?")[0]}`);
    }
    return response;
  }
}
