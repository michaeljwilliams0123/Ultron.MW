import type { Env } from "./lib";

const repo = "michaeljwilliams0123/Ultron.MW";
const endpoint = "https://api.github.com/repos/" + repo;
const unavailable = Object.freeze({ ok: false, error: "authenticated-github-readback-unavailable" } as const);

// No caller-selected origin, ref, headers or anonymous fallback. The owner supplies a
// dedicated read credential for this private repository in Worker secret settings.
export async function readSchedulerMain(
  env: Pick<Env, "GITHUB_REPO" | "GITHUB_TOKEN">,
  fetchImpl: typeof fetch = fetch,
) {
  const token = env.GITHUB_TOKEN;
  if (env.GITHUB_REPO !== repo || typeof token !== "string" || !token || /\s/.test(token)) return unavailable;
  const read = async (path: string) => {
    const response = await fetchImpl(endpoint + path, {
      // Manual is supported by the pinned Workers compatibility date; all non-200 responses are rejected below.
      method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(5000),
      headers: {
        Accept: "application/vnd.github+json", Authorization: "Bearer " + token,
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "UltronMW-Scheduler",
      },
    });
    if (response.status !== 200 || response.redirected) throw Error("provider-unavailable");
    return response.json();
  };
  try {
    const metadata = await read("") as { id?: number; full_name?: string; private?: boolean; default_branch?: string };
    if (metadata?.id !== 1424939667 || metadata.full_name !== repo ||
        metadata.private !== true || metadata.default_branch !== "main") return unavailable;
    const ref = await read("/git/ref/heads/main") as {
      ref?: string; object?: { type?: string; sha?: string; url?: string };
    };
    const sha = ref?.object?.sha;
    if (ref?.ref !== "refs/heads/main" || ref.object?.type !== "commit" ||
        typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha) ||
        ref.object.url !== endpoint + "/git/commits/" + sha) return unavailable;
    return { ok: true, repository: repo, mainSha: sha, source: "github-api" } as const;
  } catch {
    return unavailable;
  }
}
