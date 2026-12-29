import type { Env } from "./lib";

const repo = "michaeljwilliams0123/Ultron.MW";
const endpoint = "https://api.github.com/repos/" + repo;
const unavailable = Object.freeze({ ok: false, error: "authenticated-github-readback-unavailable" } as const);
const MAX_TRANSIENT_RETRIES = 2;
const RETRY_DELAYS_MS = [200, 600] as const;

type ReadSchedulerOptions = {
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status >= 500 && status <= 599;
}

// No caller-selected origin, ref, headers or anonymous fallback. The owner supplies a
// dedicated read credential for this public repository in Worker secret settings.
export async function readSchedulerMain(
  env: Pick<Env, "GITHUB_REPO" | "GITHUB_TOKEN">,
  fetchImpl: typeof fetch = fetch,
  options: ReadSchedulerOptions = {},
) {
  const token = env.GITHUB_TOKEN;
  if (env.GITHUB_REPO !== repo || typeof token !== "string" || !token || /\s/.test(token)) return unavailable;
  const sleep = options.sleep ?? defaultSleep;
  const read = async (path: string) => {
    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
      let response: Response;
      try {
        response = await fetchImpl(endpoint + path, {
          // Manual is supported by the pinned Workers compatibility date; all non-200 responses are rejected below.
          method: "GET", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(5000),
          headers: {
            Accept: "application/vnd.github+json", Authorization: "Bearer " + token,
            "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "UltronMW-Scheduler",
          },
        });
      } catch {
        if (attempt < MAX_TRANSIENT_RETRIES) {
          await sleep(RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
          continue;
        }
        throw Error("provider-unavailable");
      }
      if (response.redirected) throw Error("provider-unavailable");
      if (response.status === 200) return response.json();
      if (isRetryableStatus(response.status) && attempt < MAX_TRANSIENT_RETRIES) {
        await sleep(RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
        continue;
      }
      throw Error("provider-unavailable");
    }
    throw Error("provider-unavailable");
  };
  try {
    const metadata = await read("") as {
      id?: number; full_name?: string; private?: boolean; visibility?: string; default_branch?: string;
      owner?: { id?: number; login?: string; type?: string };
    };
    if (metadata?.id !== 1424939667 || metadata.full_name !== repo ||
        metadata.private !== false || metadata.default_branch !== "main") return unavailable;
    // Internal repositories require an organization. Pin this personal owner
    // even when visibility is explicit. Never accept a conflicting value.
    const owner = metadata.owner;
    if (owner?.id !== 308995719 || owner.login !== "michaeljwilliams0123" ||
        owner.type !== "User") return unavailable;
    if (metadata.visibility !== undefined && metadata.visibility !== "public") return unavailable;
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