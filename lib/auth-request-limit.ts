import { createHash } from 'node:crypto';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const url = process.env.UPSTASH_REDIS_URL;
const token = process.env.UPSTASH_REDIS_TOKEN;
const redis = url && token ? new Redis({ url, token }) : null;
const limits = { destination: 5, source: 20 };
const shared = redis && {
  destination: new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(limits.destination, '10 m') }),
  source: new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(limits.source, '10 m') }),
};

// Single-process fallback for installations without Upstash.
const buckets = new Map<string, { count: number; until: number }>();
async function take(scope: keyof typeof limits, value: string) {
  const key = 'sifex:recovery:' + scope + ':' + createHash('sha256').update(value).digest('hex');
  if (shared) {
    try { return (await shared[scope].limit(key)).success; }
    catch { /* Keep local limits during a Redis outage. */ }
  }
  const now = Date.now();
  const bucket = buckets.get(key);
  if (bucket && bucket.until > now) return ++bucket.count <= limits[scope];
  if (buckets.size >= 10000) {
    for (const [id, item] of buckets) if (item.until <= now) buckets.delete(id);
    if (buckets.size >= 10000) return false;
  }
  buckets.set(key, { count: 1, until: now + 600000 });
  return true;
}

export async function allowAuthRequest(req: Request, destination: string) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('x-real-ip');
  if (ip && !(await take('source', ip))) return false;
  return take('destination', destination.toLowerCase());
}
