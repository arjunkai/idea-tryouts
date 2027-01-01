# Decisions

Every choice made while building it, one line each, in the order they were made. A number in brackets in a comment, or
"decision 551", is a line here. A later one overrules an earlier one: coins came in with 72 and went with 496. The
reasons, as far as they are needed, stand in the comments beside the code.

1. TypeScript 7.0.2 throughout.
2. Biome for lint and format.
3. `shared/` is consumed as source.
4. Run Vitest from a path with an upper-case drive letter.
5. The reducer updates state in place.
6. Grader normalisation uses a constant prior of 20 grades.
7. Family favouritism needs three grades of each kind.
8. Length control shifts every dimension by the same z.
9. Mock rounds and real rounds keep separate grading history.
10. Length caps are enforced by clipping, not by failing.
11. Short texts are scored as if they had 150 words.
12. "Unlock" is on the vocabulary list, so the interface says "opens".
13. The held-out rubric phrasing H is not exported from the shared package index.
14. The dev-cap file has one extra field, `softCap`.
15. Providers return the answer unvalidated; the call function validates.
16. What the mock tower does in a real round.
17. Ideas are ordered by roster, not by who finished first.
18. Grade reasons are linted but never regenerated or rewritten.
19. Style calibration changed two rules, not the pass line.
20. `npm run dev:mock` keeps its own world.
21. The Claude executable path is written with `~`.
22. Local judges sit whenever Ollama is up in a real round.
23. Provider-reported limits hold; the app's own caps are recomputed.
24. `call.failed` carries `started`.
25. The rules detector normalises text first.
26. First-run pacing.
27. Left for chunk 02 on purpose.
28. The Claude CLI's per-call overhead is 4,700 tokens for estimates.
29. The lessons list sits at the bottom of the sidebar.
30. Skills and docs in this session.
31. One emphasis per line: bold the name, no background highlight.
32. The skip link shows only on keyboard focus.
33. The impeccable `teach` step was skipped in the audit.
34. Colour roles, so one colour never means two things.
35. The feed marks who and what kind, the way game event logs do.
36. The skip link is a strip across the top of the page.
37. Only the dashboard may talk to the server.
38. The lessons list collapses with a caret; it has no X.
39. No dimmed overlay tour; lessons point instead.
40. The skip link sits in the page's flow.
41. The sidebar scrolls by itself when the window is short.
42. Stay a web app for now; a desktop wrapper would not make it faster.
43. Evidence calls belong to no round.
44. Checklist rows.
45. Practice families.
46. Sanitiser order: echo check, rules, model, rules again.
47. Spotlighting marks lines, not words.
48. The canary rides in every grader's batch, with its clean twin.
49. Held-out judges: practice ones are gullible on purpose; no real one is configured yet.
50. The estimate field starts empty.
51. Evidence words carry a three-bar icon.
52. Panel dots sit in half-point columns, filled when the customer leaned towards buying.
53. The lab's bar is the better of chance and the metadata baseline.
54. The panel's rescale lives in the self-test event, not in config.
55. Lab checklist calls are cached by benchmark, judge, item and sample; canary grades by run.
56. Critique A/B: not run.
57. Feed: the trophy is for winners only.
58. Rarity and "already exists" thresholds are starting points.
59. Test plans fall back to a rule.
60. Practice mode never touches local models, even in the lab.
61. Skills and docs in this session.
62. Thirteen pages, four labelled groups, never collapsed.
63. Only firing asks for confirmation.
64. The level-up banner stays until dismissed.
65. The Reports inbox has no count badge and never nags.
66. The result form is one column, checked on save, and never asks for the result.
67. Autoplay: Stop, not Cancel, and it stops by itself for anything that needs a decision.
68. "Your calls" shows counts per band in words.
69. The town is a seven-block grid opened ring by ring.
70. Town points are reducer state; `town.level_up` is an event.
71. An outcome counts 14 days after the result, not before.
72. Pay follows the integrity rules; where an input is missing, the office vote stands in.
73. XP values are lower than the spec's first numbers, and moods don't stack.
74. Titles change only when the user promotes.
75. Upkeep and building income apply only to towers that played the round.
76. A new tower is paid for by all towers together.
77. Notebooks: a curator on a free model, a control agent, and private lessons that stay private.
78. Reports are templates over recorded numbers.
79. The ceremony is part of the page, built with CSS and `requestAnimationFrame`.
80. My ideas groups follow decisions, and a built idea sits with the shortlist.
81. The field office is a noticeboard until City.
82. The season is ten rounds, set in the balance file.
83. Drawn on the 2D map, and not.
84. Skills and docs in this session.
85. What the code review changed.
86. What the second review pass changed.
87. A flag from the sanitiser model alone no longer costs pay.
88. Cloud providers go through the Vercel AI SDK v7, installed from the root.
89. A cloud tower is built when its key first appears.
90. Three ways to ask for JSON, stepping down on a refusal.
91. Rate limits become signs, and short ones are waited out.
92. The tower paces itself to the provider's published limits.
93. LongCat is treated as a paid tower.
94. NVIDIA and LongCat have no jury seat and no held-out seat.
95. Gemini, Groq and OpenRouter each get a jury judge when their tower plays, and a held-out judge when it doesn't have to.
96. Stage C: how the tournament is run.
97. The call function charges a paid tower at the table price.
98. What the code review changed (medium, on stage C and the cloud towers).
99. What the third code review changed (medium, on `shared/src/state.ts`, `events.ts` and `server/src/evidence/`, the code no earlier pass had covered).
100. The town is to be the home screen (planned 2026-12-02; not built).
101. A design-context file for whoever draws a page.
102. The project will be public (2026-12-02).
103. The town-first shell, built on the 2D map (2026-12-02).
104. The design pass (2026-12-03).
105. What the evidence share was paid on is recorded, and Grading health counts the fallbacks (Opus polish session, 2026-12-03).
106. The full customer panel runs between rounds, or on request (Opus polish session, 2026-12-03).
107. The evidence job is shown beside the round estimate, from the town's own recent jobs (Opus polish session, 2026-12-03).
108. A notebook's lesson history, with restore (Opus polish session, 2026-12-03).
109. The town is drawn by code, with no downloaded models.
110. Own camera rig, own picking, own labels.
111. The picture ends in a fixed chain.
112. Three settings, all user settings and not events.
113. The home view frames what has been built.
114. A scooter is one number on one track.
115. A tower's name is on a plate, never on its roof.
116. One mark for one job.
117. A notice that needs no answer leaves by itself.
118. The picture's level is found by measuring, and the town rests at 30 frames a second.
119. A person is something to point at once drawn 24 px tall.
120. What arrived goes on the tower's own plate, as a sum.
121. The flat map follows the 3D camera's rules, in its own maths.
122. Tools named by the user were read before they were installed.
123. First person stays the brief's hidden extra; the open way in is the tower's sheet.
124. The launch reveal runs on its own clock after `round.finished`, not on the launch events as they arrive.
125. The camera goes off by itself only when nothing is being done, and gives the view back.
126. The amber halo stops at whatever stands in front; the cream one still shows through.
127. A level gained and a round's end make one trip.
128. The walk is found by typing a word on the town, and "found" is a setting.
129. The walker is the size of the town's people and walks the geometry that is drawn.
130. On foot the town's own interface goes, and one plate says where you are and which keys do what.
131. Look in lands over the person's shoulder; a ride keeps its distance.
132. The grading room and the Grader lab go inside the Grader lab landmark; each tower's lobby is its meeting room.
133. A plate read on foot wraps and stays whole on the screen.
134. The lab's two rooms are one roofless building with low walls.
135. What is in the rooms is drawn as shapes; the words are on a plate read where the thing is.
136. A desk's standing never leans on the held-out judges, and an anchor counts once.
137. A doorway is left only on a step towards it.
138. A plate read on foot shows while its thing is in front, and keeps clear of the Leave button.
139. The door's sign changes with the round, not at random.
140. What the code review of the 3D town found, and what was done.
141. The idea focus applies in every round, and a round's own brief wins where the two disagree.
142. Only the writer is told the focus.
143. Seeds follow the focus by taking away, never by replacing.
144. The practice tower has a set of ideas for each focus, and its critics, graders and notebooks go by the idea, not the round.
145. The balance run counts early levels from an agent's own first round, and no number was changed.
146. What the code review of the idea focus found, and what was done.
147. The six-cell check drafts and nothing more, and its grade is not the held-out judges'.
148. A headline is handled by rules, and only the check uses it so far.
149. "Took a headline's word" is read beside what chance gives.
150. Three audit findings settled in the stylesheet, and a test holds them.
151. The pizzeria says who it is closed to, on a plate and on its sheet.
152. A round's pitches hang as notes on a whiteboard on each office floor.
153. What the six-cell check measured, and what was left as it is.
154. The app icon is parked, and the house with the spark stays for now.
155. What the code review of the six-cell check, the pizzeria's sign, the whiteboard notes and the browser script found, and what was done.
156. The night and dusk, second pass, measured against targets written first.
157. The lobby is pale glazing by day and a lit room by night.
158. The districts' names lie on the 3D town at the flat map's spots, as map labels, and give way to plates.
159. Idle life: smoke while orders cook, aviation lights that flash, a lit forecourt; no cars, and birds tried and left out.
160. The seasons' looks: by the date where the browser is, recolouring only what grows and what weather lies on.
161. What the code review of the look's second pass found, and what was done.
162. The local model's tower cooks its own, and nothing of its orders shows at the pizzeria.
163. A scooter has a sheet, and the camera looks at its road, not at it.
164. Ride along: the driver's view is on offer, asked for and hidden with the walk.
165. What the code review of the kitchen and the scooter's sheet found, and what was done.
166. The audit's three performance items, measured before and after.
167. What a plate says is said in words, and Windows contrast themes keep what colour alone was carrying (audit A5 and A6).
168. Two looks, day and night, from one set of tokens.
169. No grade of an idea is shown in the town.
170. The line at the top of the town is for what changes; what has always stood is said on the building.
171. Everything over the town is one slim material that takes the town's light.
172. Everyone on staff in one list: the Agents page.
173. The flat map is not shown on the way to the 3D town.
174. The second run of the six-cell check: the fall in variety under the AI focus repeated.
175. The review of the two looks, the overlays and the Agents page: seven findings, all taken.
176. The thin treasury: the scripted player keeps someone only if it can carry them, and no number was changed.
177. A replay refuses to start a round; that was why a slow one stopped.
178. What the look at what was not looked at found (decision 168's list), and what was fixed.
179. Both looks are neutral: white and black ink by day, near-black and light ink by night.
180. The review of this session's work: five findings, all taken.
181. The flat map's own look: the 3D town's board seen from above, to the window's edges, keeping the town's time.
182. The review of the neutral looks and the flat map: three findings, all taken.
183. A stopped tower's sheet has its fix on it.
184. A picked thing lands in the middle of the clear part of the window.
185. The halos keep their shapes while the town moves.
186. The town opens over its own outline in glass.
187. The shadows reach as far as the view, and fade where they end.
188. The town's marks are one small round mark, and a plate reads as a legend.
189. The review of decisions 183 to 188: seven findings, all taken.
190. A closed notice stays closed after a reload.
191. A plate slides off another's stem before it stands taller.
192. Seen under real Windows contrast themes: the town washed out on the light ones, a plate ran off the edge, a chip said "Not Set Up".
193. The review of decisions 190 to 192: six findings, all taken.
194. The sidebar's groups say what is in them: Work, People, Records, You.
195. The game never holds the work back unless the user plays for coins.
196. The review of decisions 194 and 195: three findings taken, two left.
197. Ideas are written problem first.
198. Each step of the idea work is measured before and after: `npm run eval:ideas`.
199. Ideas are framed, then picked by the town, then written.
200. A drag always moves the town, and the camera tilts.
201. Each landmark's sheet says something true and opens a page.
202. The review of decisions 197 to 201: eight findings, all taken.
203. The town's level and population show only on the game's pages.
204. Towers in lists are a colour chip, grades are plain letters, and every podium place has an outline.
205. Carry-on and stop are asked as counts; step two measured.
206. The office vote's rubric on the literature (rubric-v2, grade@3), and the startup checks counted apart.
207. Judges: one line per call, a panel's median, fixed calibration examples, the sanitiser's family kept off, agreement per round (grade@4).
208. "For evidence" is earned, not given.
209. What the grades track.
210. The review of decisions 206 to 209: seven findings taken, one answered.
211. A pizza count is a number.
212. A dropdown's arrow has room.
213. "First things to try" is one row that opens a panel beside the sidebar.
214. The town card's panel floats under it.
215. Finishing "First things to try" is final.
216. No bar towards an agent's next level either.
217. Hiring: the tower choice stands apart from the candidates.
218. A coin amount is words, like a pizza count.
219. The icon pass: a picture only where it is the label or marks a state.
220. What the staff game changes, and what it no longer costs.
221. Mark a round's ideas before their grades show.
222. The review of decision 221: five findings taken.
223. The board's rows lead with originality and usefulness.
224. Agents on paid towers grade no peers unless asked.
225. A candidate's card leads with the angle, and the page says what the tower does with it.
226. Past four agents a tower, hiring suggests another model family.
227. The review of decisions 224 to 226: two findings taken, two answered.
228. The finish's eleven P2s, done.
229. The review of decision 228: seven findings taken.
230. The town's looks are open from the start and live in View.
231. The icon list, what was left.
232. Three of the baseline's P3s.
233. No raise requests when not playing for coins.
234. "First things to try" is gone; its five items are a guide in the README.
235. Two of the critique's P2s.
236. The critique's five remaining P2s.
237. Boxes inside panels are a tint, not a second border.
238. Five of the critique's P3s.
239. The user chooses the trait a promotion adds, or none.
240. Two quieter P3s from the critique.
241. The board's spread strip no longer averages.
242. A round's summary leads with its headline awards.
243. Mood says its scale.
244. The Town page's Delivery panel sums by tower.
245. A briefly overloaded service is waited out, longer each time.
246. The game's words: what does nothing is hidden, the rest says what it does.
247. The build's cap on each cloud provider is 400 calls, not 50.
248. Watch mode is the director's: hands off, and it cuts between shots.
249. Groq's free limits, read from Groq itself.
250. Watch mode starts by itself after two quiet minutes, only when nothing is running.
251. "Picture" in View is "Graphics".
252. What the code review of watch mode and idle watch found, and what was done.
254. The gate leaves room for the next call's tokens, and Gemini's free day is 20.
255. Deliveries: parked scooters are scenery; a delivery waits parked at its tower, hands over, and dissolves; every scooter keeps its distance in its lane.
256. Plates hold their place and ease to a new one.
257. How motion is checked.
258. Small things that were pointed at.
259. The hand-off at the tower.
260. A tower may fall back to a second model of the same family.
261. The wording pass.
262. A tower that runs its own model sends no scooters.
263. The Ollama tower's default writer stays qwen3.5:4b.
264. A second drafting form: a card, many titles, a floor, then quality.
265. The owner ranks each round's ideas.
266. Simulated buyers say why they would pass, not how many would buy.
267. Call ids continue across processes.
268. What the code review of decisions 264 to 267 found, and what was done.
269. NVIDIA: Nemotron Ultra as the candidate judge, Kimi as the tower's writer, and no cloud checker before the lab.
270. The diverging form stays off: its first measure is flat, and the card fights the brief.
271. The card follows the brief; measured again, the diverging form still stays off.
272. Each grader's agreement with the owner's rankings is shown, and blind rankings count in the office vote's standing.
273. Step 7: the head-to-head plays Swiss rounds and can rank a whole round, on request.
274. What the code review of decisions 271 to 273 found, and what was done.
275. Problem mining behind the six-cell check.
276. The writing prompts name no tower or town.
277. Market news as a third pool for the six-cell check; taken out again before the first release.
280. The Calls page: what each agent asked a model and what came back.
281. What the prompt audit found first, and the quick fixes.
282. The Usage page shows what the local models run on.
283. The writer's answer form follows the order the prompt lists the parts.
284. The writing prompts' contradictions removed.
285. Mined problems made no visible difference to the ideas; no round gets them yet.
286. What the code review of decisions 276 to 285 found, and what was done.
287. The prompt fixes, measured: the town's names are gone; the counts match the test a little more often in one form only.
288. A cloud judge is measured from the app's Grader lab, not from `npm run lab`.
289. The town says what works in the background.
290. The town's lag on return was a line of scooters without end; it is cut, and the page renders once a frame.
291. A Grader lab run counts failed calls apart, and one cut short is not a measure.
292. What the code review of decisions 290 and 291 found, and what was done.
293. A free cloud tower is never stopped by the build's allowance; its own day cap guards it.
294. A local answer is capped at its form's limits, and a call says where its time went.
295. What the code review of decision 294 found, and what was done.
296. The status line names the checker being tested now, and stays one line.
297. The Calls page folds runs of the same work and says what each call was for.
298. OpenRouter's back-room judge and comparer move to GLM 5.3.
299. What the code review of decisions 296 to 298 found, and what was done.
300. The jury's shared part first (`grade@5`) changes the grades, so rounds keep `grade@4`.
301. Each idea says what could stall building it with AI, and copies a build brief.
302. What the code review of decision 301 found, and what was done.
303. A tower's card shows a meter for each limit that is set.
304. The usage card shows every limit the gate enforces, and saving the limits form keeps what was set.
305. More of the pass: a tower says what it works on that no agent owns, an evidence run that ended early says why, a model switch isn't a stop, and every provider's build count shows.
307. Two computers measured: a desktop's card (RTX 4080 Super) does about 21 local rounds an hour, 32 with two slots.
308. `eval:rubric` reads another model's verdicts; on them, neither calibration examples nor the shared part first shows a difference, so rounds keep `grade@4` with its examples.
309. The laptop's card is not three times slow: the 9B was sharing it with the app's models.
310. The critique A/B judges stored drafts against their revisions; it writes nothing new.
311. A night run on Autoplay: local towers until a stop time, the machine checked before each round.
312. What the code review of decisions 308 to 311 found, and what was done.
313. The Kickstarter matched-pair check of the head-to-head.
314. Decide asks for the owner's pick before any judge's reasons show.
315. Nemotron Ultra, measured whole in the Grader lab, beats neither baseline; no checklist or step 7 uses it.
316. Cloudflare and Cohere host back-room judges for the measures only.
317. The Usage page's "This machine" says how fast each local model has written lately, from its own calls.
318. A full card spills model memory to system RAM while `ollama ps` says 100%.
319. "This machine" warns when a model's newest calls write under half its own best here, with no reload.
320. What the code review of decisions 313 to 319 found, and what was done.
321. A Grader lab run can be stopped from the Lab page.
322. "Measured" means measured and passed.
323. The Kickstarter matched pairs, first results: neither judge picks the funded project better than chance.
324. Data use is shown where the owner decides what to send.
325. A rolling day cap says when it really has room again.
326. A round's time estimate counts each tower's per-minute caps.
327. A private idea with no judge it may go to says so, apart from "no independent judge".
328. Founder fit's row reads its own stage.
329. "This machine" says what the app keeps on disk.
330. The town's status line says when the Grader lab is building its benchmark or testing the panel.
331. The evidence checks and a head-to-head can be stopped from the status line.
332. What the code review of decisions 321 to 331 found, and what was done.
333. No flag for generic first tests: measured, the writers almost never write one.
334. No rule that refuses ideas naming the town's places: the prompt fix already holds.
335. "This machine" warns when the app needs more local models than Ollama keeps loaded.
336. A night run leaves its last half hour for the customer panels.
337. `eval:critique` can judge with fewer calls: `--whole-only` and `--judges`.
338. "Your own idea first": written before a round's ideas show, kept beside them, not graded yet.
339. What the code review of decisions 333 to 338 found, and what was done.
340. The shared part first leans better against a second outside judge, not yet enough to switch; calibration examples still show nothing.
341. A structured answer sent as a JSON string is read as the object inside.
342. A laptop that slept into Modern Standby held its graphics card to 24 W; a night run now keeps the screen awake too.
343. The critique A/B, first result: the local judge prefers revisions a little; no outside judge confirms it yet, so "deepen this idea" waits.
344. The critique A/B's core comparison cuts both sides.
345. With both sides cut to the core, the local judge still prefers revisions.
346. What the code review of decisions 340 to 345 found.
347. Groq's first picks on the critique pairs lean against revisions, too few to say.
348. A focus for the fields the owner is in.
349. The office vote's rubric is tested against an outcome: Kickstarter matched pairs, graded as a round's jury grades.
350. Bigger local judges on the Kickstarter pairs and the office vote's rubric, planned.
351. "Your own idea first" is graded blind by the jury's judges on this machine, in the round's own batches.
352. A laptop goes into Modern Standby while jobs run, when its screen turns off.
353. What the code review of decisions 351 found, and what was done.
354. The first rounds under a focus on the owner's own fields: every idea aimed at one of them, half of them software one person could build.
355. The office vote's rubric, graded as the jury grades, does not tell funded from unfunded Kickstarter projects.
356. A tower's model that fails most of its calls says so on the status line, with the way to change it.
357. What the code review of decision 356 found, and what was done.
358. Bigger local judges on the Kickstarter pairs: a hint of skill head to head, none in the rubric's grades.
359. The Grader lab can measure bigger checkers when a run names them.
360. The critique A/B with outside judges: they show no preference for revisions, so "deepen this idea" is not built.
361. The shared part first (`grade@5`) still leans better, now on a second measure from Groq; not settled, so rounds keep `grade@4`.
362. The Grader lab on a full benchmark: none of the four local checkers is better than chance.
363. The office vote's route to evidence is the owner's blind rankings; marks-first is now on.
364. With the writer held the same, that focus still moves ideas into the owner's fields; it doesn't clearly move them towards software one person could build.
365. Confidence in the grades, built from research 72: one track-record line, a p-value for the owner agreement, "A above B" on demand, and a precision report on the Lab page.
366. What the code review of decision 365 found, and what was done.
367. Cloudflare's gradings were cut off at its default 256 output tokens; fixed, and with them the third outside reference for `grade@5` says no; a writer trial shows the 9B writes better ideas than the 4B.
368. NVIDIA Tower writes with Nemotron 3.5 Super, and a stronger computer's local writers with qwen3.5:9b.
369. The Idea board's marking flow, gone through from end to end.
370. The evidence card in plain words, and a tracker for passes.
371. The first fixes from the look and wording audit of 2026-12-19.
372. Profile says what the next level needs in words, not as a countdown of points.
373. How an idea was made, from the record.
374. What the code review of decision 373 found, and two small changes.
375. The worlds focus keeps the owner's background apart from their target users.
376. The focus is named for its two lists.
377. Leaving a form with unsaved changes asks "Save your changes?".
378. Status signals: what a mark says, and where it stands.
379. An agent's portrait in place of colour circles; hiring and founding kept and said plainly; the sidebar's theme icon gone.
380. The agent panel in parts, one button height, and the gold on the next step.
381. The game layer without chores: mood only where it matters, a quiet XP bar, awards as pills, traits said plainly, "rate" for the owner's marks, a wording pass.
382. What the code review of decisions 377 to 381 found, and what was done.
383. Three of the audit's open P1s.
384. The Lab's strips under their words.
385. A row opens its panel from anywhere on it; three small P2s.
386. The audit's P2s on Round, Decide and Briefs.
387. The theme has its own Appearance section in Settings.
388. Spacing on every page: notes under their checkboxes, values on a row's middle, intros with their filters.
389. A tower's limit sign comes down once its time has passed, with no round asking.
390. The taskbar icon is sharp again.
391. The audit's P2s on Usage, Briefs, Decide, Round and Settings.
392. The 12B writer trial, judged as far as the cloud's days allow: no reading, and the 9B stays.
393. Watch mode is the picture alone.
394. About you: one place on Profile for what the app knows about the owner.
395. A model the provider refuses is said at once, with "Choose another model".
396. The rest of the audit's P2s, and two answers.
397. What the code review of decisions 389 to 396 found, and what was done.
398. In watch mode, taking hold of the view hands the camera over.
399. Check a model in Settings: the provider's list and "Test this model".
400. The town's View menu and set-up, tidied.
401. The literature pass on the 105 features with no published backing.
402. A pass over the town's overlays.
403. Two figures the app worked out and never showed, and Profile's best idea in words.
404. Ranking a round: one list, dragged into order or moved with the arrows, from a shuffled start.
405. The thumbs ask one question: worth building?
406. Idea board, shorter.
407. The dashboard pass of 2026-12-20, to production patterns.
408. The View menu holds view commands; preferences moved to Settings.
409. Topics to press for the idea focus; no trending feed.
410. What was found good is kept as it is.
411. Topics are their own field of the idea focus.
412. Settings, made readable.
413. Focus on a field is a quiet edge, not the keyboard ring.
414. The feed: one view for everyone, and what it names opens.
415. A round's results, in medal colours and results rows.
416. Leniency and Agreement (r) on Agents.
417. The trait trial, first of four: Customer Whisperer shows no gain.
418. The 2D map, made calm.
419. 2D deliveries ride the 3D town's ride engine.
420. One fixed view of the 2D map.
421. Signs, rings and the card.
422. The status line's action is part of the line.
423. Kept, and why.
424. A machine too slow for 3D opens on the 2D map.
425. Asked before the 3D town on a computer it was slow on.
426. The next level says how it comes, with no count.
427. The 3D plates move calmly.
428. A cloud key typed in Settings, saved to .env.
429. Play for coins and No score are taken out of Settings.
430. Scenery is not a thing.
431. A bar to the next level, and the points in the open.
432. A disabled button is a quiet solid grey.
433. Ask before an action that loses something.
434. Slow work says so on the control that started it, and Profile's level reads like the panel's.
435. Times said on their own carry AM or PM and the zone.
436. Usage's tower cards: a row, then columns.
437. Reopen only what can be fixed, and say what to do in words.
438. A fix control says it is checking, then what it found.
439. A tower's Limits form in groups, and the line named.
440. Snow lies on a thing, and the thing shows at its edge.
441. The 2D map is one preset view of the towers and the pizzeria, and every tower's name is on its roof.
442. The pizzeria's mark is a solid slice on a tile in its own red.
443. The halos are one crisp line, drawn by the town's own effect.
444. Trees are cut finer, every thing on the 2D map has one corner, and a press on a name is a press on its tower.
445. No miniature blur.
446. A scooter rides a ramp, and pulls away gently.
447. A place's orders keep their shape.
448. The pizzeria's sign is a pizza on a board with a slice drawn out.
449. Full, picked by hand, draws four samples a pixel; a main road has one line.
450. Every tower shows from the first minute; one with no key is a building site with its key field.
451. The 2D map is drawn a little smaller, with a shaded rim.
452. A tower still to come has its name over its building site.
453. The pizzeria has no pools of light.
454. A key field has its eye inside it and Save key beside it; a state tag stands beside the name it qualifies.
455. A person's plate points at the person.
456. A desk is a desk, with a chair and a screen on a stand.
457. A person's halo is the person's own shape.
458. The lights come on in the towers after dark.
459. A person's panel in the town says who they are, and their tower's name is a way to it.
460. The landmarks' faults, found on a town made up for the look.
461. The noticeboard stands in the 3D town again, as scenery.
462. Every landmark reads as the thing it is; the tallest is a stepped tower; the noticeboard can be opened.
463. Nothing is drawn outside the town's square, and the paper beyond it stays pegged out.
464. The walk is "First-person view", in the View menu, and it arrives looking at the room.
465. A frame's cost comes from the graphics card's own timer, and Automatic keeps measuring while the town runs.
466. The slow-computer dialog keeps its row.
467. The models gone over close up: what each lacked, and what was done.
468. An input that ends a watch the town started by itself is never thrown away.
469. Rods too thin for a clean shadow cast none.
470. A change to one thing draws that thing only, and the app writes down what holds its page up.
471. The town on a sharp screen: what opening it holds up, and how Full draws there.
472. LongCat is taken out, and a provider has to be proven before it stands in the town.
473. Where a couple of seconds went, and what was done about it; towers' outsides at the screen's real density.
474. First-person view is taken out.
475. Watch mode's tower shot holds the tower whole, in the middle, from a side no neighbour blocks; and the rest of the ledger's first pass.
480. Only proven, reputable providers: the review of 2026-12-21.
481. Past ten seconds the loading line says what it waits on and offers the 2D map.
482. The dashboard looked over at a sharp screen's real density.
483. Claude Opus 5.6 and Sonnet 5.6 are in the config; nothing runs on them.
484. The logo is a tower that looks back at you.
485. A pass bar said out of a number holds that share.
486. Interviews alone are "some" evidence, never "strong"; a test's share carries its range.
487. The app copies the world once a day.
488. A test draws every page.
489. The logo: the tower rising into view.
490. The dashboard looked over once more, with what the checks had gained.
491. A second reader, given only the pictures, and what it found.
492. A new logo reaches the taskbar and the title bar by itself.
493. Office is folded into Agents.
494. Grader lab leaves out rounds that wait for the owner's blind ratings.
495. The plates over the 3D town leave off "Tower".
496. "Play for coins" is gone.
497. What the owner typed or chose is not lost by accident.
498. What is running is one line on every page, and a round can be stopped.
499. Founding a tower tries its AI first, and a founded tower can be closed.
500. One meaning of "shortlisted", and a missed check is run again.
501. The grading filter sees through more disguises, and lets ordinary sentences be.
502. Speed in a town that has run for months.
503. Two test tools: fast-check and axe-core.
504. Every page fits at 200% zoom.
505. A fresh player on the fixed app, and what it found.
506. A second fresh player, 72 points.
507. The rest of the town's models looked at, and winter reaches every roof.
508. The practice tower is called Practice Tower.
509. New people first: one question, plain names, ideas before chores.
510. The opening and the welcome.
511. Sounds, few and quiet.
512. What the pass of 2026-12-23 found broken.
513. What was seen in the hour after.
514. The opening is one movement, seen to its end, and lifts off a finished town.
515. One copy of the app for each town, and no terminals.
516. An idea says what it takes and what was found about it, and a letter says what it means.
517. Music that says a round is running, and a speaker beside View.
518. Settings: every change is saved where it is made.
519. The window keeps the browser's own taskbar identity.
520. The phone is its own small app over the owner's own private link.
521. A running round is said once, in the side menu.
522. What ended is a mark beside its page, never a box on every page.
523. A form that starts or locks something is kept as a draft, never sent by leaving it.
524. A stop is the owner's, never the AI's fault; a welcome asks before it promises.
525. The Grader lab uses judges on this computer unless told otherwise.
526. A name in the town is its thing.
527. What was said blind stays said, and Decide's advice can be followed.
528. Graders see no sample reasons (`grade@6`).
529. The build brief was given to an AI for the first time, and rewritten.
530. The app starts from its server packed into one file.
531. A hidden town gives its picture's memory back.
532. A start applies the events since the last one.
533. What the second try found.
534. A tower stopped by one of the app's own limits leads to that limit.
535. One press saves an idea, and its own test comes first.
536. The town comes back at once.
537. The start.
538. The opening's notes come before the town's first picture.
539. A button leads to what would work, or is not there.
540. The phone never changes what is under the thumb, and never loses a press without a word.
541. A search of Hacker News for "Does it already exist?" was built, measured, and left out.
542. A tick belongs to the code it was made on.
543. A date is read on the clock it was written by.
544. Every promise is on a list, and tried.
545. Every figure is on a list, and worked out again.
546. The window opens while the server starts.
547. A Claude tower its plan holds is asked about again.
548. A local model is let go when the computer runs short of memory.
549. A town isn't lost to a disk, a damaged file or another version, and a key stays where it is.
550. A setting is tried by what it changes, and no program writes to a town the app has open.
551. The design review of December 2026: ideas lead, and a screen says what is so, once.
552. The town's line stands in the row after Dashboard, and "Read N ideas" is gone.
553. One set of parts, drawn as lines; a round says how far along it is.
554. A message that comes up by itself is one short line, and goes away.
555. The new look is the app's, and the last 36 screens were brought up.
556. A round keeps the computer awake while it is plugged in, and Settings says what becomes of one that is left alone.
557. Every screen was set beside real apps, and is on one list.
558. A message over the town stands in the middle of the top edge.
559. The grade leads, and an idea's row has no fact tags.
560. Groq's outside judge answers: four ideas a call, room to think, and a lost call counts against the minute.
561. Fewer pages: thirteen became six and a button.
562. Rounds: the ideas in sight, the feed at its side, and nothing twice.
563. No page gives an idea one letter.
564. An arrow stays with the idea it began with.
565. New round: one question, and at its side who writes and who grades.
566. Ideas: every idea in one list, and an open one is the idea.
567. Saved holds the comparing and the tests; Decide is gone as a page.
568. People: Track record and Staff in one, and a person is a page.
569. Usage: each AI on a line, and why it last stopped stays said.
570. Settings: eight lines, each saying how it is set.
571. What the letters mean is a page, and holds the Grader lab.
572. What four new people met.
573. The new look: what a page is at the left, over the town; the work at the right.
574. The town at the left is the person's own, drawn beside the page.
575. Rounds in the new look: Yes and No in one pill, and the grades only when they are asked for.
576. Ideas in the new look: one search, and an open idea with its graders standing on the letters they gave.
577. Saved in the new look: trying an idea out is counting yeses and nothing else, and comparing is a page of its own.
578. People in the new look: a face each, titles that go up by themselves, and six people to an AI.
579. Usage in the new look: who is in trouble first, one choice of who writes, and one building for each AI.
580. New round in the new look: the question and Start at the left, one Start for one round or many, and a short page before the first.
581. Settings in the new look: its parts are a menu at the left, and each setting is a line with one control.
582. How it works is a page, what the grades mean leads back to where it was asked, and the welcome's second step is tried.
583. One person in the new look: a staff card in front of the town.
584. New versions: one box at a quiet moment, then only the words in the menu, and an update that undoes itself when anything fails.
585. The test of an idea written as an order with one plain condition: built as a trial, not used by a round yet.
586. What made the server grow while it stayed open: two things it never let go of.
587. A season is "Season 1" everywhere, and one ceremony was checked card by card.
588. Two parts beside each other from 1,121 px; one under the other below that.
589. What six AI testers found on the real app, and what was mended.
590. What stood out on opening the build: things that jump, a black side, hiring.
591. What two checks found that broke a promise to a new person.
592. Trying an idea out: one test, one set of numbers.
593. What is counted, and what is said of it.
594. What couldn't be reached, or was lost on the way.
595. The design the owner set: the whole dashboard after real, modern dashboards.
596. What the new pages leave out.
597. The town's page: what lies over it is 44 high and says its name.
598. One set of words, on the phone too.
599. What a fresh pair of eyes tripped over.
600. Eleven reported faults, looked for in the new version.
601. What only a real computer showed.
602. The front page of the repository.
603. What came up late, and the way back to the city.
604. The menu of every page stands beside the town.
605. The town's light goes with the look of the app, and no count stands on a plate.
606. A card over the town is built as a map shows a place.
607. Every other round in one list, all of them in sight.
608. A person's page has one part at a time, and folds nothing.
609. The whole town in view as it opens, with the same air round it at every size, and a turn by quarters.
610. A person and an open idea stand in the middle.
611. One General page in Settings, and air between the menu's rows.
612. The watch mode's shots.
613. The town's light is the current time's again.
614. A season stands over its rounds in a band.
615. A warning looks like one, and has one place on every page and over the town.
616. Saved holds only what is saved, and no button starts a round again.
617. What two testers missed.
618. When somebody rose a level is kept, and told with its round.
619. Nothing moves when a field is saved, and a band is seen in both looks.
620. The card of the town shows it from one place at every size.
621. The core of two ideas is compared with both cut to it, always.
622. What three testers looked for on an idea’s page and didn’t find.
623. An idea is one page, with its two grades beside it.
624. What somebody did, round by round.
625. Compare ends with its question.
626. What the fourth tester, on the finished page, still had to work out.
627. What a habit does was tried, and a title brings none any more.
628. The app is called Idea Tryouts, and its 23 characters are agents.
629. Claude is paid for with the plan, or with a key of one's own, and only a press in Settings chooses the key.
630. The download needs nothing else: Node comes with it, and Claude Code is found wherever it was installed.
632. What somebody new met in the download: a key's page is where the key is made, and a practice customer means what they say.
633. What only real services showed: Claude stopped over seven characters, and a made-up key was taken by three of four.
634. With Smart App Control on, the download doesn't start, and it says so in plain words.
635. The Mac download is an app whose window is macOS's own and whose program lies in the person's Library.
636. "Keeps failing" is over with the first round that goes right.
637. A new version is told as the app opens, has its own line in the menu, and Cancel stops it.
638. The app's address no longer shows in the corner under the mouse.
639. A control says what it belongs to.
640. Settings stand in soft boxes, what belongs together in one.
641. An effect gives React nothing but a clean-up, and there is a net under the whole app.
642. No free grader in the app: off Hacker News it guesses.
643. No figure for "will it catch on" from Claude either.
644. The Windows download starts with a program of its own.
645. Looking an idea up on the web stays out: three tests, none passed.
646. An idea's page has a link that asks the web whether it exists already; and a Mac stays awake during a round.
647. A saved idea without a number asks for one, and speaks of answers only where somebody can answer.
648. The key field is a plain field that shows dots, no password field: Edge, whose window the app runs in, put a second eye beside ours and offered to save the key.
649. An update that is on its way keeps the app open with its window closed, as a round does.
650. Going back takes hold before it asks the older version anything: two windows at once threw that version away.
651. In a narrow window a row to rate has the idea on a line to itself, and its grades and answer under it.
652. A word that well-known apps have a set phrase for is that phrase (Appearance, Effort, Input, Output).
653. Every request of a private round asks again whether its AI may see it, not only the round as it starts.
654. On a Mac the app doesn't put back a version the person went back from; a newer one it does.
655. What a page says of a state is held against what the app then does: with every judge off the agents still grade.
656. The way out of a question is "Cancel", but where that could mean the thing itself (stopping a round).
657. A light after dark stops at what stands through its wall, or lies in front of it: the night layer is drawn nearer than it is, and came through a face just before it in teeth.
658. Where updating fails, the download page is one press away: an app that can't update can't get its own repair.
659. "Check now" opens the box when there is a new version: whoever pressed asked for it.
660. A window that starts on a page makes its town while nobody is at it, and is past the opening; and the menu's card has pictures of its own size.
661. Edge is told not to sign the app's window in by itself, and a window's folder that is signed in is made anew once: nothing outside Edge can sign it out, and what the page keeps is 2 MB of it. An older version, after "Go back", can sign it in again, and then it stays so: nobody can tell that from a person's own sign-in.
