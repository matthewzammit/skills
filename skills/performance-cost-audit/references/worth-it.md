# Is it worth it?

True is not the same as worth it. Ask these in order, and stop at the first one that settles it.

1. **Was it chosen on purpose?** Look in the docs, the plans, the commit messages, the comments near the code and
   `git blame` of the lines. Also the config `keep` list. On purpose: not offered. Say what you found and where.
2. **What money does it save per month?** From the bill or the usage page, not from the price list alone. A free tier
   with room to spare saves $0.
3. **What time do people get back?** People x times per month x seconds saved. Then ask whether **anyone waits** on it.
   A request that runs in the background, that nobody waits for, saves no user time, however slow it is.
4. **What does it cost to do?** Effort, and what could go wrong: what else uses the same file, table or cache, and how
   a stale or smaller answer would show.
5. **Who has to do it?** This repo, the person (a setting, a plan, a bill), or another team (their files, their service).

**It passes** when it is not on purpose and crosses a `worth` line in the config: money saved per month of at least
`moneyPerMonth`, or at least `secondsPerVisit` off a visit that someone waits for. Passing is not a yes: a high risk
can still make your pick "leave it". So can few users: when hardly anyone feels it and no launch is close, your pick is
"later", with the number of users that would change it.

## Say how you know each number

| Word | Means | Example |
|---|---|---|
| counted | read from the code or a listing | "the screen calls the list 3 times" (counted) |
| measured | timed or weighed on a real run | "23.3 MB" (measured) |
| estimated | worked out from an assumption you state | "about 1.9 s on a 10 Mbit/s line" (estimated) |

Every number has a unit. A column of sizes says KB or MB on each value or in its header.

## A worked pass

One real run, a mobile app. The seconds and the visit are an example of how to work them out.

| Question | Answer |
|---|---|
| On purpose? | No. Nothing said why the photos were stored that large. |
| Money per month | Not checked: the image host's bill was not seen. |
| Time | 91 photos, 23.3 MB (measured). About 4.5 MB at the same dimensions as JPEG quality 85 (measured on copies). A screen that shows 12 of them loads about 3 MB now, about 0.6 MB after: about 1.9 s less at 10 Mbit/s (estimated), and the person waits for it. |
| Effort and risk | Small. Same dimensions, so the other product that shows these files looks the same. |
| Who | The person: they decide about files that another product also shows. |
| **Result** | **Worth it.** Over 0.3 s per visit, not on purpose. |

## Three worked refusals

The numbers here are examples.

| Question | A preload of the next screen's data |
|---|---|
| On purpose? | **Yes.** A commit message says it makes the next screen open with no spinner. |
| **Result** | **Not offered.** It looks like a wasted call in a trace, and it is a choice. |

| Question | A settings call repeated 3 times at app start |
|---|---|
| Money per month | $0 |
| Time | 200 ms each (measured), in the background. Nobody waits for it. |
| **Result** | **True, not worth it.** It saves no user time and no money. |

| Question | A cache in front of a database read |
|---|---|
| Money per month | $0: the database bill is flat and small. |
| Time | About 40 ms per visit (estimated), 60 people a month. |
| Effort and risk | A day, and a new way to show old data. |
| **Result** | **True, not worth it.** Under both lines, with a real risk. |
