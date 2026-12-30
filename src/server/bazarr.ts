/** What Jellyfin knows about a video, to find it again elsewhere. */
export interface Video {
  /** The file's name, without folders: both programs see the same files, but not always at the same path. */
  file: string;
  /** Set for an episode. */
  episode?: { season: number; number: number };
  /** Of the film, or of the episode's series. */
  tvdbId?: number;
  imdbId?: string;
}

interface Series {
  sonarrSeriesId: number;
  tvdbId?: number;
  imdbId?: string;
}

interface Episode {
  sonarrEpisodeId: number;
  season: number;
  episode: number;
  path: string;
}

interface Movie {
  radarrId: number;
  imdbId?: string;
  path: string;
}

/** The video isn't in Sonarr or Radarr, so Bazarr can't search for it. */
export class UnknownVideo extends Error {}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? "";

export class Bazarr {
  readonly #baseUrl: string;
  readonly #key: string;

  constructor(baseUrl: string, apiKey: string) {
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    this.#key = apiKey;
  }

  /** Asks for a search for Japanese subtitles. Bazarr only queues it, and answers at once. */
  async search(video: Video): Promise<void> {
    const wanted = "language=ja&forced=False&hi=False";
    if (video.episode) {
      const all = (await this.#data<Series>("series")).filter(
        (series) =>
          (video.tvdbId && series.tvdbId === video.tvdbId) || (video.imdbId && series.imdbId === video.imdbId),
      );
      for (const { sonarrSeriesId } of all) {
        const episodes = await this.#data<Episode>(`episodes?seriesid%5B%5D=${sonarrSeriesId}`);
        const found =
          episodes.find(({ path }) => fileName(path) === video.file) ??
          episodes.find(({ season, episode }) => season === video.episode!.season && episode === video.episode!.number);
        if (found) {
          const ids = `seriesid=${sonarrSeriesId}&episodeid=${found.sonarrEpisodeId}`;
          await this.#request(`episodes/subtitles?${ids}&${wanted}`, "PATCH");
          return;
        }
      }
    } else {
      const movies = await this.#data<Movie>("movies");
      const found =
        movies.find(({ path }) => fileName(path) === video.file) ??
        movies.find(({ imdbId }) => video.imdbId && imdbId === video.imdbId);
      if (found) {
        await this.#request(`movies/subtitles?radarrid=${found.radarrId}&${wanted}`, "PATCH");
        return;
      }
    }
    throw new UnknownVideo();
  }

  async #data<T>(path: string): Promise<T[]> {
    return ((await (await this.#request(path, "GET")).json()) as { data: T[] }).data;
  }

  async #request(path: string, method: "GET" | "PATCH"): Promise<Response> {
    const response = await fetch(`${this.#baseUrl}/api/${path}`, {
      method,
      headers: { "X-API-KEY": this.#key },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Bazarr answered ${response.status} for ${path.split("?")[0]}`);
    return response;
  }
}
