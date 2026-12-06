import type { Metadata } from 'next';
import { requireOwner } from '@/lib/owner';
import { env } from '@/lib/env';
import { stripe } from '@/lib/stripe';
import { PUBLISH_THRESHOLD, WEIGHTS } from '@/lib/score';
import { addGap, addPriority, togglePriority } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'War Room', manifest: '/war-room.webmanifest', robots: { index: false } };

/** The AI workforce. Schedules mirror the Claude scheduled tasks; this page cannot see whether a run succeeded. */
const WORKFORCE = [
  { name: 'Chief of staff', job: 'Morning brief, meeting prep, reply drafts', when: 'Weekdays 07:13' },
  { name: 'Chief of staff', job: 'Evening review: done, slipped, tomorrow', when: 'Weekdays 18:22' },
  { name: 'Chief of staff', job: 'Weekly rollup, assigns next week', when: 'Sundays 17:41' },
  { name: 'Finance', job: 'Stripe and PayPal snapshot, tax set-aside', when: '1st of month 09:07' },
  { name: 'Gap scanner', job: 'Finds and scores market gaps', when: 'On request' },
  { name: 'Marketing', job: 'Campaigns, content, SEO', when: 'On request' },
  { name: 'Video editor', job: 'Edits short-form video', when: 'On request' },
  { name: 'Compliance', job: 'UK law check; can halt any agent', when: 'On request' },
];

/** Revenue straight from Stripe: active subscriptions × their monthly amount. */
async function revenue() {
  let mrr = 0, active = 0, recent = 0;
  const weekAgo = Date.now() / 1000 - 7 * 86400;
  for await (const sub of stripe().subscriptions.list({ status: 'active', limit: 100 })) {
    active++;
    if (sub.created > weekAgo) recent++;
    for (const item of sub.items.data) {
      const { unit_amount, recurring } = item.price;
      if (unit_amount == null || !recurring) continue;
      const perMonth = recurring.interval === 'year' ? 1 / 12 : recurring.interval === 'month' ? 1 : NaN;
      mrr += (unit_amount / 100) * (item.quantity ?? 1) * (perMonth / (recurring.interval_count || 1));
    }
  }
  return { mrr: Number.isFinite(mrr) ? mrr : null, active, recent };
}

export default async function WarRoom({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireOwner();
  const sp = await searchParams;
  const db = env().DB;
  const [rev, priorities, hotGaps, counts] = await Promise.all([
    revenue().catch(() => null),
    db.prepare('SELECT * FROM priorities ORDER BY done, created_at DESC LIMIT 20').all<{ id: number; title: string; done: number }>(),
    db.prepare(`SELECT id, title, score, published_at FROM gaps WHERE status = 'published' AND score >= ?
                ORDER BY published_at DESC LIMIT 5`).bind(PUBLISH_THRESHOLD).all<{ id: number; title: string; score: number; published_at: string }>(),
    db.prepare(`SELECT sum(status = 'draft') AS drafts, sum(status = 'published') AS published FROM gaps`)
      .first<{ drafts: number | null; published: number | null }>(),
  ]);

  const now = new Date();
  const hour = Number(now.toLocaleString('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/London' }));
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const today = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' });
  const open = priorities.results.filter((p) => !p.done);
  const kpis = [
    { label: 'MRR', value: rev?.mrr == null ? '—' : `£${Math.round(rev.mrr).toLocaleString('en-GB')}` },
    { label: 'Subscribers', value: rev?.active ?? '—' },
    { label: 'New subs (7d)', value: rev?.recent ?? '—' },
    { label: 'Published gaps', value: counts?.published ?? 0 },
    { label: 'Draft gaps', value: counts?.drafts ?? 0 },
  ];

  return (
    <main className="os">
      <header className="os-top">
        <h1>VIBPULSE OS</h1>
        <span className="muted">{today}</span>
      </header>
      {sp.m && <p role="status" className="os-panel">{sp.m}</p>}
      {rev == null && <p role="status" className="os-panel">Stripe did not answer, so revenue shows —.</p>}

      <section aria-label="Key numbers" className="os-kpis">
        {kpis.map((k) => <div key={k.label} className="os-panel"><div className="muted">{k.label}</div><div className="stat">{k.value}</div></div>)}
      </section>

      <div className="os-grid">
        <section aria-labelledby="crew" className="os-panel">
          <h2 id="crew">AI workforce</h2>
          <ul className="os-list">
            {WORKFORCE.map((a) => (
              <li key={a.job}><strong>{a.name}</strong> <span className="os-when">{a.when}</span><br /><span className="muted">{a.job}</span></li>
            ))}
          </ul>
          <p className="muted os-small">Runs as Claude scheduled tasks. Briefs arrive as phone notifications.</p>
        </section>

        <section aria-labelledby="core" className="os-core">
          <div className="os-orb" aria-hidden="true"><div /></div>
          <h2 id="core">{greeting}, Iain.</h2>
          <p>{open.length
            ? <>{open.length} {open.length === 1 ? 'priority is' : 'priorities are'} open. First: <strong>{open[0].title}</strong></>
            : 'No open priorities. Add one to point the workforce at it.'}</p>
          <p className="muted">Each new subscriber adds £149 MRR.</p>
        </section>

        <section aria-labelledby="today" className="os-panel">
          <h2 id="today">Today&apos;s priorities</h2>
          <form action={addPriority} style={{ display: 'flex', gap: 8 }}>
            <input name="title" required maxLength={200} aria-label="New priority" placeholder="Revenue-first task" />
            <button type="submit">Add</button>
          </form>
          <ul className="os-list">
            {priorities.results.map((p) => (
              <li key={p.id}>
                <form action={togglePriority} style={{ display: 'inline' }}>
                  <input type="hidden" name="id" value={p.id} /><input type="hidden" name="done" value={String(!p.done)} />
                  <button className="ghost" type="submit" aria-label={p.done ? `Mark not done: ${p.title}` : `Mark done: ${p.title}`}>{p.done ? '☑' : '☐'}</button>
                </form>{' '}
                <span style={{ textDecoration: p.done ? 'line-through' : undefined }}>{p.title}</span>
              </li>
            ))}
          </ul>

          <h2>Gap alerts (score ≥ {PUBLISH_THRESHOLD})</h2>
          {hotGaps.results.length ? (
            <table><tbody>
              {hotGaps.results.map((g) => <tr key={g.id}><td>{g.title}</td><td>{Number(g.score).toFixed(1)}</td>
                <td className="muted">{g.published_at?.slice(0, 10)}</td></tr>)}
            </tbody></table>
          ) : <p className="muted">No published gaps yet.</p>}
        </section>
      </div>

      <details className="os-panel">
        <summary>New gap</summary>
        <form action={addGap}>
          <label>Title <input name="title" required maxLength={200} /></label>
          <label>Market <input name="market" required maxLength={120} /></label>
          <label>Gap type <select name="gap_type">{['pricing', 'feature', 'service', 'quality', 'market', 'adoption'].map((t) => <option key={t}>{t}</option>)}</select></label>
          <label>Report (evidence, competitor weaknesses, product idea, £ min/ideal/max) <textarea name="summary" required rows={10} maxLength={8000} /></label>
          <div className="grid">
            {Object.entries(WEIGHTS).map(([k, w]) => (
              <label key={k}>{k} ×{w} <input name={k} type="number" min={0} max={10} step={0.5} required /></label>
            ))}
          </div>
          <label>Sources, one per line as <code>Name | https://url</code><textarea name="sources" rows={4} /></label>
          <label><input type="checkbox" name="publish" style={{ width: 'auto' }} /> Publish now (needs score ≥ {PUBLISH_THRESHOLD})</label>
          <label><input type="checkbox" name="is_sample" style={{ width: 'auto' }} /> Free public sample</label>
          <button type="submit">Save gap</button>
        </form>
      </details>
    </main>
  );
}
