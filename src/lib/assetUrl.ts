/**
 * URL of a file in public/. Next.js doesn't add the base path to URLs used
 * in fetch() or CSS, so a build served from a sub-path (such as GitHub Pages,
 * https://user.github.io/repo/) needs it put in front here.
 */
export function assetUrl(path: `/${string}`): string {
  return `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}${path}`;
}
