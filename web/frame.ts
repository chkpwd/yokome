/** How long a line must stay before its picture is worth cutting. */
const WAIT_MS = 700;

let wanted: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Puts the picture at `url` into `image` once it has arrived. Null forgets the last request. */
export function showFrame(image: HTMLImageElement, url: string | null): void {
  if (url === wanted) return;
  wanted = url;
  clearTimeout(timer);
  if (!url) return;
  timer = setTimeout(() => {
    const loading = new Image();
    // On failure the picture that is there stays.
    loading.onload = () => {
      if (url === wanted) image.src = url;
    };
    loading.src = url;
  }, WAIT_MS);
}
