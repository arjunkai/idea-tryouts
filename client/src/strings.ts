/** "A", "A and B", "A, B and C". */
export function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The look that follows the computer's own, by the name of what is on it. */
export const sameAs = (agent: string): string =>
  /Windows/.test(agent)
    ? "Same as Windows"
    : /Mac OS/.test(agent)
      ? "Same as macOS"
      : "Same as this computer";

/**
 * A tower's reason in the app's words only: the provider's own text, which the app puts in brackets
 * after its sentence, is dropped when it carries a web address (decision 371). It was dropped for a
 * tower that sat out but not for one stopped mid-round, so Round showed Google's raw quota message.
 */
export function plainReason(reason: string): string {
  return reasonParts(reason).plain;
}

/**
 * The app's own sentence apart from what the provider sent, which stands in brackets after it: "max completion
 * tokens reached before generating a valid docu..." was the whole of a message in the town (the owner, 2026-12-24).
 */
export function reasonParts(reason: string): { plain: string; said: string | null } {
  const after = /^([\s\S]*?[.!?]) \(([\s\S]+)\)\.?$/.exec(reason);
  if (after?.[1] && after[2]) return { plain: after[1], said: after[2] };
  // As it was written before the brackets: "Groq turned the request down (400): its words".
  const old = /^(.+ turned the request down \(\d+\)): ([\s\S]+)$/.exec(reason);
  if (old?.[1] && old[2]) return { plain: `${old[1]}.`, said: old[2] };
  return { plain: reason, said: null };
}

export const S = {
  headings: {
    updates: "Updates",
    updateReady: (version: string) => `Idea Tryouts ${version} is out`,
    updatingTo: (version: string) => `Updating to ${version}`,
    goBackAsk: (version: string) => `Go back to version ${version}?`,
    goBackCopyAsk: "Put the town back as well?",
    asAGrader: "As a grader",
    background: "Background",
    habits: "Habits, told to them before each idea",
    roundByRound: "Round by round",
    tryingOut: "Trying it out",
    wordsMean: "What the words mean",
    welcomeFirst: "You answer first",
    judges: "Judges",
    yourAis: "AI providers",
    otherWays: "Other kinds of test, and when it starts",
    notRatedYet: "Not rated yet",
    sideBySide: "Side by side",
    stoppingRound: "Stopping",
    seeGradesNow: "See the grades now?",
    // Before an action that loses something (decision 433): the question names what is lost.
    clearCallsAsk: "Clear what the AIs were asked?",
    removeKeyAsk: (name: string) => `Remove ${name}’s key?`,
    removeBriefAsk: "Take this question out?",
    stopRoundAsk: "Stop this round?",
    slow3d: "Use the 3D town on this computer?",
    // Leaving a form with changes not saved (the owner, 2026-12-19).
    saveChanges: "Save your changes?",
    keepDraft: "Keep what you typed?",
    lettersMean: "What the grades mean",
    trust: "Can you trust them?",
    judgesTested: "How the judges were tested",
    // Settings: the list of its sections (research 30, item 10).
    simpleGuess: "A simple guess",
    // The town home and its HUD (research 31).
    townPanel: "Town",
    pizzeria: "Pizzeria",
    noticeboard: "Noticeboard",
    // A scooter's sheet and its plate: one model call on its way.
    delivery: "Delivery",
    deliveryTo: (tower: string) => `Delivery to ${tower}`,
    app: "Idea Tryouts",
    // The six places of the menu (decision 561). "Usage" is the owner's own word for it.
    rounds: "Rounds",
    ideas: "Ideas",
    saved: "Saved",
    people: "Agents",
    agentsMatrix: "Who graded whom",
    usage: "Usage",
    town: "Town",
    settings: "Settings",
    liveFeed: "Feed",
    // The round's own record of how an idea was made, never the writer's account of itself (research 73).
    theIdea: "The idea",
    gradersSaid: "What the graders said",
    ideaMaking: "How it was made",
    privacy: "Privacy",
    phone: "Linked devices",
    phoneSteps: "How to set it up, once",
    removePhoneAsk: (name: string) => `Remove ${name}?`,
    replaceTypedAsk: "Use the note?",
    removeNoteAsk: "Remove this note?",
    // Decision 207: agreement between the office vote's graders, read against experts' 56%.
    // Precision named for what it is: agreement among graders, not correctness (VIM 2.15; de Vet 2006).
    // Decision 208: the office vote's label changes only on measured agreement.
    calls: "Requests",
    callAsked: "Asked",
    callAnswer: "Answered",
    // Decision 209: what the grades track.
    // "Briefs" until 2026-12-23: none of four new people read it as the place to ask (decision 509).
    briefs: "New round",
    askFor: "What do you want ideas for?",
    callHistory: "What the AIs were asked",
    whoLearns: "Who may learn from your words",
    whatIsKept: "What is kept",
    howItLooks: "How it looks",
    thisComputer: "This computer",
    aboutYou: "About you",
    inEveryRound: "In every round",
    ideaWork: "How much each idea is worked on",
    closeAiAsk: (name: string) => `Close ${name}?`,
    checksFound: "What the checks found",
    whoWrites: "Who writes",
    welcome: "Welcome to Idea Tryouts",
    autoplay: "Several rounds in a row",
    formerStaff: "Agents who left",
    roundSettings: "Rounds",
    // Opus polish session: a notebook's lesson history (decision 108).
    roundsToRate: "Rounds to rate",
    ratedRounds: "Rated",
    noGradesYet: "Too few ideas rated yet",
    general: "General",
    personal: "Personalization",
    fitsYou: "For whether an idea fits you",
    yourOwn: "Yours",
    didBest: "The idea that did best",
    prizes: "Prizes",
    myPicks: "My picks",
    wholeSeason: "The whole season",
    givesPoints: "What gives points",
  },
  buttons: {
    updateNow: "Update and restart",
    updateNotNow: "Not now",
    updateSkip: "Skip this version",
    updateHide: "Hide",
    updateAfter: "Update after the round",
    openDownloads: "Open the download page",
    checkNow: "Check now",
    seeNew: "See what’s new",
    goBackTo: (version: string) => `Go back to ${version}`,
    keepVersion: "Keep this version",
    useCopy: "Use the copy",
    seeWelcome: "See the welcome again",
    startRounds: (n: number) => `Start ${n} rounds`,
    startRun: "Start rounds",
    connect: "Connect",
    leaveItOut: "Leave it out",
    cancel: "Cancel",
    save: "Save",
    compareThem: "Compare",
    changeIt: "Change",
    setNumber: "Set the number",
    unsave: "Unsave",
    keepSaved: "Keep it saved",
    skipToGrades: "Skip to the grades",
    pickOne: "Pick one",
    rateFirst: "Rate first",
    seeGrades: "See the grades",
    startARound: "Start a round",
    goToSaved: "Go to Saved",
    showFlatMap: "Show the 2D map",
    keep2d: "Keep the 2D map",
    use3d: "Use 3D",
    saveChanges: "Save",
    keepEditing: "Keep editing",
    keepDraft: "Keep it as a draft",
    copyBrief: "Copy for a coding AI",
    pairPhone: "Pair a phone",
    removePhone: "Remove",
    removeNamedPhone: (name: string) => `Remove ${name}`,
    keepPhone: "Keep it",
    useNote: "Use as my question",
    useNoteIdea: "Use as my own idea",
    removeNote: "Remove",
    keepNote: "Keep it",
    replaceTyped: "Use the note",
    keepTyped: "Keep what I typed",
    // The town home and its HUD (research 31).
    closeSheet: "Close",
    watchMode: "Watch the town",
    resetView: "Reset the view",
    savePicture: "Save a picture",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    startRound: "Start round",
    // One press keeps an idea (decision 535). A building for it is the town's, and stands apart from saving.
    addToTown: "Put it in the town",
    reject: "Reject",
    undo: "Undo",
    gradeAgain: "Try the grading again",
    stopIt: "Stop the grading",
    openSettings: "Go to Settings",
    openPower: "Change in Windows",
    changeSleep: "Change this",
    closeForm: "Close",
    saveKey: "Save key",
    useThisKey: "Use this key",
    addIt: "Add",
    keepCalls: "Keep them",
    keepRunning: "Keep it running",
    stopRound: "Stop round",
    keepRating: "Keep rating",
    // The eye inside the key field: its name, for a tooltip and a screen reader.
    showKey: "Show key",
    hideKey: "Hide key",
    // Opus polish session: the full customer panel on request (decision 106).
    // Opus polish session: a notebook's lesson history (decision 108).
    closeAi: "Close it",
    keepAi: "Keep it",
    addToQueue: "Keep this question for later",
    leaveOut: "Leave them out",
    changeYou: "Change",
    stopAutoplay: "Stop after this round",
    // A column's help: a button that shows what the column means (the audit of 2026-12-21: a title on
    // a header reached no keyboard).
    openGuide: "Open the full guide",
    skipWelcome: "Skip",
    next: "Next",
    back: "Back",
    goAsk: "Set up the round",
    watchPractice: "Watch a practice round",
    startTestToday: "Start it today",
    saveResult: "Save result",
    editNumbers: "Edit the numbers",
    notNow: "Remind me later",
    stopAsking: "Stop asking",
    pause: "Pause",
    showAllText: "Show all of it",
    showLess: "Show less",
    stopTest: "Stop",
    rejectIdea: "Reject the idea",
    connectAnAi: "Connect an AI",
    watchPrizes: "Watch the prize-giving",
    tryAgain: "Try again",
    openAgain: "Open it again",
    openTown: "Open town",
    clearSearch: "Clear the search",
    runChecks: "Run the checks",
    takeItOut: "Take it out",
    changeTest: "Change the test",
    anotherTest: "Test it again",
    saveTheResult: "Save the result",
    skipIt: "Skip",
    changeLimit: "Change limit",
    seeRequests: "See requests",
    connectAnother: "Connect another AI",
    showAllCalls: "Show all of them",
    openItAgain: "Open it again",
    takeQuestionOut: "Take it out",
    goToIt: "Go to it",
    turnJudgeOn: "Turn a judge on",
    stopNow: "Stop now",
    goBack: "Back",
    goBackIt: "Go back",
    removeIt: "Remove",
    replaceIt: "Replace",
    testIt: "Test",
    showCode: "Show a code",
    clearIt: "Clear",
    testJudges: "Test them",
    testJudgesAgain: "Test them again",
    discard: "Discard",
    goOn: "Go on",
    turnTown: "Turn",
    openIt: "Open it",
    seeIdeas: "See your ideas",
    rateIdeas: "Rate your ideas",
    rateThem: "Rate them",
    seeWhy: "See why",
  },
  labels: {
    newVersion: "New version",
    tellNew: "Tell me about new versions",
    appName: "Idea Tryouts",
    wordRound: "Round",
    wordAis: "Ollama, Claude, Groq",
    wordHabit: "Habit",
    wordSave: "Save or reject",
    wordSeason: "Season",
    wordAway: "While you’re away",
    noJudgeLeft: "Nobody grades",
    moreChoices: "More choices",
    privateLine: "Only use AIs that don’t learn from my words",
    justOne: "Just one",
    usedOfLimit: "Used of its limit",
    notAsked: "Not asked",
    leftOut: "Left out",
    nextToOthers: "Next to the others",
    whoseIdeas: "Whose ideas",
    seeWhoGraded: "See who graded whom",
    typical: (line: string) => `Typical ${line.toLowerCase()}`,
    whatYoullDo: "What you’ll do",
    whatCounts: "What counts as a yes",
    howManySay: "How many have to say yes",
    howManyAsk: "How many you ask",
    dropUnder: "Drop it if fewer than this many say yes",
    arguedAgainst: "Argued against it",
    riskiestGuess: "Riskiest guess",
    existsAlready: "Does it already exist?",
    searchWeb: "Search the web",
    forIt: "For it",
    againstIt: "Against it",
    findIdea: "Find by idea, agent or AI",
    newest: "Newest",
    doFirst: "Do this first",
    buildIf: "Build it if",
    dropIf: "Drop it if",
    whyOptional: "Why, if you like",
    saveHead: "Save",
    otherRounds: "Other rounds",
    pagesOfRounds: "Pages of rounds",
    onThisPage: "On this page",
    gradesWord: "Grades",
    pagesOfIdeas: "Pages of ideas",
    pagesOfRequests: "Pages of requests",
    pageBefore: "The page before",
    pageAfter: "The next page",
    rejected: "Rejected",
    youSaidYes: "You said yes",
    youSaidNo: "You said no",
    notRated: "Not rated",
    asYouRanked: "As you ranked them",
    usefulFirst: "Most useful first",
    mostUseful: "Most useful idea",
    allAis: "Every AI",
    anyRound: "Every round",
    whatItIs: "What it is",
    originality: "Originality",
    usefulness: "Usefulness",
    takes: "What it takes",
    partProblem: "Problem",
    partFor: "Who it’s for",
    partToday: "What they do now",
    partHow: "What it does",
    addOwnIdea: "Add an idea of your own",
    yes: "Yes",
    no: "No",
    lettersMean: "What they mean",
    // Navigation and toggles on the town home: links and switches, not actions.
    view: "View",
    stillView: "Reduce motion",
    watchWhenIdle: "Turn the town while I’m away",
    saving: "Saving",
    savedMark: "Saved",
    phoneOn: "Use Idea Tryouts on your phone",
    phoneAddress: "Its address",
    phoneAccount: "Tailscale account",
    phoneKeep: "Stay on when I close the window",
    phoneQr: (address: string) => `QR code for ${address}`,
    flatMap: "2D map",
    light: "Time of day",
    // "Graphics", not "Picture": "Picture: Automatic" reads as something other than the drawing quality (decision 251).
    picture: "Graphics",
    fullScreen: "Full screen",
    claudeMay: "May learn",
    claudeOff: "Doesn’t learn",
    pictureAuto: "Automatic",
    pictureHigh: "Full",
    pictureMedium: "Balanced",
    pictureLow: "Fastest",
    lightNow: "Current time",
    lightDay: "Day",
    lightDusk: "Evening",
    lightNight: "Night",
    theme: "Theme",
    themeSystem: sameAs(globalThis.navigator?.userAgent ?? ""),
    themeLight: "Light",
    themeDark: "Dark",
    season: "Season",
    seasonDate: "Current season",
    seasonSpring: "Spring",
    seasonSummer: "Summer",
    seasonAutumn: "Autumn",
    seasonWinter: "Winter",
    // Tower signs short enough for the 2D map; the full words are on the status line and the sheet.
    signBusy: "Busy",
    signBreak: "On a break",
    signClosed: "Closed",
    signFrozen: "At its limit",
    signRepairs: "Repairs",
    signNoPower: "No power",
    connecting: "Connecting",
    offline: "Offline",
    briefPlaceholder: "startup ideas",
    critics: "Critics",
    ideasPerAgent: "Ideas from each agent",
    filterTower: "AI",
    filterRound: "Round",
    none: "None",
    /** What an empty table cell shows; a screen reader hears "None" instead. */
    emptyCell: "–",
    level: "Level",
    // Absolute agreement against agreement once each grader's level is removed (research 72, statistics 4).
    notGraded: "Not graded",
    grader: "Grader",
    flagged: "Tried to sway graders",
    // The fixed question behind the thumbs (research 81), now said where they stand: two people took them for "save".
    yourVote: "Worth building?",
    thisHour: "Requests, last hour",
    thisWeek: "Requests, last 7 days",
    lastDay: "Requests, last 24 hours",
    lastDayTokens: "Tokens, last 24 hours",
    lastDayUsd: "Spent, last 24 hours",
    lastDayModel: (model: string) => `Requests, last 24 hours, ${model}`,
    lastDayModelTokens: (model: string) => `Tokens, last 24 hours, ${model}`,
    thisRoundTokens: "Tokens, latest round",
    thisRoundUsd: "Spent, latest round",
    thisRound: "Requests, latest round",
    // Under "Stop rounds at this share of your Claude plan" in a tower's Limits (decision 438).
    model: "Model",
    // Claude's plan has a rolling five-hour window; "Session" alone did not say so (the owner, 2026-12-20).
    pizzeria: "Pizzeria",
    // A scooter's sheet: who and where, beside each link, and why a call waits (the gate's own words).
    awards: "Awards",
    // On a tower's row under Briefs while Private brief is ticked: the brief won't go to it.
    failedOnly: "Only failed",
    callWhen: "When",
    callWho: "Who",
    callIn: "In",
    callOut: "Out",
    callTime: "Time",
    practice: "Practice",
    callEveryone: "Everybody",
    callDoing: "What for",
    callAnything: "Everything",
    callTown: "The town",
    // One name for the judges outside the rounds' families (decision 236).
    callBackRoom: (ai: string) => `${ai}, an outside judge`,
    callOutside: "An outside judge",
    statusShortlist: "Saved",
    statusShelve: "Shelved",
    skipToContent: "Skip to content",
    /** Beside Saved, while a date of a test has come. */
    isDue: "Due",
    mainNav: "Pages",
    chance: "How likely is it to pass?",
    idea: "Idea",
    passBar: "Build it if",
    chancePick: "No guess",
    judge: "Judge",
    /** The planted tricks by what was added, for the Grader lab. */
    // Under the name on the plate of a tower still to come (decision 452): why it is a site.
    siteNotConnected: "Not connected yet",
    overnight: "Through the night",
    howItWorks: "How it works",
    askExample: "An app I could build in a weekend that freelancers would pay for",
    knows: "What you know well",
    skills: "What you can do",
    reach: "Who you can reach",
    affordableLoss: "What you can afford to lose",
    advantage: "What you have that others don’t",
    constraints: "What you’d never do",
    privateProfile: "Keep these from AIs that learn from my words",
    sampleSize: "Out of how many",
    resultPass: "Pass",
    resultFail: "Fail",
    // Between the two numbers the owner had set: neither for the idea nor against it (decision 592).
    resultYours: "Your call",
    resultNotEnough: "Not enough data",
    critiqueCycles: "Revisions",
    marksFirst: "Hide the grades",
    keepAwake: "Stay awake for a round",
    awakeMains: "While plugged in",
    awakeAlways: "Always",
    awakeOff: "Never",
    howWindowsIsSet: "Sleep in Windows",
    // Idea focus: the four choices, and the box for the user's own words (research 38, section 5).
    focusAiBuild: "Things you can build with AI",
    focusSoftware: "Software and apps",
    focusLocal: "A local business",
    focusAnything: "Anything at all",
    // Named for its two lists since target users joined (decision 376): "worlds" no longer fit.
    focusWorlds: "From your background",
    // Founder fit (what you know from inside) and the market (who you build for) are two questions
    // in startup usage, so the two lists are named for them (decision 375).
    focusWorldsList: "Your background, one per line",
    // General examples, never the owner's own projects: every user sees these (the owner, 2026-12-20).
    focusAimsList: "Who you want to build for, one per line",
    focusMade: "What you’ve built",
    focusOwn: "A note to every writer, in every round",
    // One-click topics for the own-words box (the owner, 2026-12-20): recognition over typing from a blank
    // box. They are words the owner could have typed, not outside text, so they go where the box goes.
    topicHealth: "Health and care",
    topicMoney: "Money and personal finance",
    topicLearning: "Learning and schools",
    topicClimate: "Climate and energy",
    topicSmallBusiness: "Small businesses",
    topicDevTools: "Developer tools",
    topicAccess: "Accessibility",
    topicScience: "Science and research labs",
    topicHousing: "Housing and renting",
    topicFamilies: "Parents and families",
    stageSurveyed: "Surveyed",
    stageFoundation: "Foundation",
    stageFrame: "Frame",
    stageFacade: "Facade",
    stageComplete: "Complete",
    fieldTesting: "Testing",
    // "Open" read as a test still running, on ideas whose test had passed and been kept.
    fieldOpen: "Kept",
    fieldResultIn: "Result in, not decided yet",
    fieldClosed: "Closed, lesson learned",
    // Opus polish session: a notebook's lesson history (decision 108).
    writer: "Writer",
    gradersDone: "Graders done",
    points: "Points",
    prizePerson: "Agent of the season",
    prizeImproved: "Most improved",
    prizeFairest: "Fairest grader",
    prizeNewcomer: "Newcomer of the season",
    homeTown: "Idea Tryouts, open town",
    stoppedShort: "Stopped",
    rateThem: "Rate them",
    dealt: "Dealt by chance",
    thoughtFirst: "First ideas",
    firstDraft: "First draft",
    whyNowIs: "Why now",
    gradedBy: "Graded by",
    takenOut: "Taken out",
    judgesDoubts: "Judges’ doubts",
    aboutTest: "About the first test",
    madeUpNo: "Made-up customers who say no",
    madeUpYes: "A made-up customer who says yes",
    oneYes: "One who says yes",
    whyOneYes: "Why one says yes",
    nearestPast: "Made before?",
    fullName: "Full name",
    checking: "Checking",
    answersSoFar: "Answers so far",
    whatCameOfIt: "What came of it",
    kindOfTest: "Kind of test",
    startsWhen: "Start",
    ownKind: "The writer’s own",
    howToDoIt: "How to do it",
    kindTalk: "Talk to people who have the problem",
    kindAd: "An ad, to see who presses it",
    kindSignUp: "A page with a sign-up",
    kindBuy: "A page with a price and a Buy button",
    kindPresale: "Sell it before it is built",
    kindByHand: "Do it by hand for a few people",
    kindBehind: "It looks automatic and is done by hand",
    kindPromise: "A signed promise or a paid trial",
    kindFund: "A crowdfunding page",
    whyOneNo: "Why one says no",
    whyAnother: "Why another says no",
    nearestLaunch: "Nearest launch",
    alwaysSay: "What they always say",
    youRated: "You rated",
    looksFor: "Looks for",
    youSaidHead: "You said",
    person: "Agent",
    usedToday: "Used today",
    usedRound: "Used this round",
    usedHour: "Used this hour",
    usedWeek: "Used this week",
    itsRound: "Its round",
    inAllRounds: "In all rounds",
    lastProblem: "Last problem",
    nowWord: "Now",
    planWeek: "Your plan, this week",
    planSession: "Your plan, this session",
    takesPart: "Takes part in rounds",
    limitDay: "Requests a day",
    limitRound: "Requests a round",
    limitHour: "Requests an hour",
    limitWeek: "Requests a week",
    limitTokensDay: "Tokens a day",
    limitTokensRound: "Tokens a round",
    limitUsdDay: "Dollars a day",
    limitUsdRound: "Dollars a round",
    didDraft: "Writing an idea",
    didCritique: "Arguing against an idea",
    didRevise: "Improving an idea",
    didGrade: "Grading ideas",
    kindOfIdea: "Kind of idea",
    topicsOptional: "Topics, optional",
    yourRound: "Your round",
    stopsAt: "Stops at",
    time: "Time",
    cost: "Cost",
    key: "Key",
    connection: "Connection",
    paysWith: "Paid with",
    startMenu: "Start menu",
    thisAi: "This AI",
    whereKey: "Where to get one",
    aiOptions: "Options",
    grade: "Grade",
    notFinished: "Not finished",
    yours: "Yours",
    writtenBy: "Written by",
    inYourWords: "In your words",
    yourOwnIdea: "Your own idea",
    town3d: "3D town",
    townDrawn: "How the town is drawn",
    townSizes: "The eight sizes",
    theIdea: "The idea",
    theRound: "The round",
    keptGoing: "Kept going",
    saidYes: "Said yes",
    saidNo: "Said no",
    aiSettings: "Settings",
    droppedIt: "Dropped",
  },
  empty: {},
  errors: {
    tryWhat: "Write down what you’ll do, then save it.",
    tryYes: "Say how many have to say yes, then save it.",
    tryOf: (yes: number) => `Ask at least ${yes} people, then save it.`,
    tryBelow: (yes: number) => `Drop it at ${yes} or fewer, then save it.`,
    tooManyLines: (over: number, max: number) =>
      `Each list keeps ${max} lines, and there ${over === 1 ? "is 1" : `are ${over}`} too many. Take some out, then try again.`,
    barRange: "The pass bar is a percentage above 0 and up to 100. Check it, then try again.",
    barNotNumber: "The bar needs a plain number, such as 40 or 2.5. Check it, then try again.",
    clearCalls: "Couldn’t clear the request history. Check the app is running, then try again.",
    callList: "Couldn’t load the requests. Check the app is running, then open the page again.",
    callTranscript: "Couldn’t load this request’s text. Check the app is running, then open it again.",
    serverUnreachable: "Idea Tryouts isn’t answering. Close it and start it again, then try once more.",
    // No number: it says nothing to a reader, and the log has it (NN/g and GOV.UK on error messages).
    serverSaid: "Try again. If it happens again, app.log in the data folder says why.",
    settingNotSaved: (reason: string) => `That setting wasn’t saved. ${reason}`,
    offline:
      "Idea Tryouts isn’t answering. It reconnects by itself, and until then nothing you change is saved.",
    // A page's code is fetched when it is first opened; after a rebuild an open tab asks for a file that has gone.
    pageNotLoaded: "This page didn’t load because the app changed after this tab was opened. Reload the tab.",
    // Anything else that stops a page being drawn: not a stale tab, so it does not say so.
    pageBroke:
      "This page hit a fault and can’t be shown. Open another page and come back. If it still fails, reload the tab.",
    // The whole app, not one page: nothing else is on the screen then (components/broke.tsx).
    appBroke: "Idea Tryouts hit a fault. Open it again: what you saved is still there.",
    ownNeedsYes: "Say what counts as a yes, then try again.",
    copyBriefFailed:
      "The browser didn’t allow copying. Allow clipboard access for this page, then try again.",
    actionFailed: (reason: string) => `That didn’t go through. ${reason}`,
    testNeedsBar:
      "This test needs a pass bar for your channel before it can lock. Look up the current figure, type it in, then try again.",
    lineTooLong: (start: string, length: number, max: number) =>
      `The line "${start}…" is ${length} characters long, and a line holds ${max}. Shorten it, then try again.`,
    resultNeedsNumbers: "Enter how many did it and out of how many, both as whole numbers, then try again.",
    resultOver: "A count can’t be higher than the number it is out of. Check the numbers, then try again.",
  },
  body: {
    /** On Stop round, resting on it: six testers of six didn't dare to press it. */
    asksFirst: "It asks first",
    /** Under the plan's figures, when a later reading didn't come through. */
    planAsRead: (when: string) => `As read ${when}`,
    /** On a finished round's own time, on Usage. */
    updateKeeps: "Your town and your ideas stay as they are.",
    updateRoundFirst: "A round is running, and it will finish first.",
    updateAfterSaid: "It will update after the round.",
    updateStopped: "The update was stopped.",
    updateWaits: "Waiting for the round to finish",
    updateCopies: "Copying your town first",
    updateDownloads: (pct: number) => `Downloading, ${pct}%`,
    updateShare: (pct: number) => `${pct}%`,
    updateChecks: "Trying the new version before it takes this one’s place",
    updateRestarts: "Restarting. This window comes back by itself.",
    updateNotAsked: "Couldn’t ask GitHub. Try again later.",
    updateOut: (version: string) => `${version} is out`,
    newestHere: "You have the newest version",
    versionIs: (version: string) => `Version ${version}`,
    nowHave: (version: string) => `You now have Idea Tryouts ${version}.`,
    tellNewIs: "Asks GitHub which version is newest, at each start and once a day",
    ownApp: "Not made by, or connected with, Anthropic or any other company whose AI it uses.",
    versionBefore: (version: string) => `Version ${version}, from before`,
    versionBeforeIs: "It is kept until the next update.",
    goBackIs: "Idea Tryouts restarts. Your town and your ideas stay as they are.",
    goBackCopy: (version: string, when: string) =>
      `Version ${version} can’t read what this one has written since. It can start with the copy of your town from ${when}. The town as it is now is kept beside it.`,
    noUpdatesHere: "Practice mode doesn’t update itself.",
    levelIs: (n: number) => `Level ${n}`,
    pointsTo: (points: string, level: number) => `${points} points to level ${level}`,
    rateMoreOf: (n: number, name: string) =>
      `Rate ${n} more of ${name}’s ideas to see what grades they usually get`,
    gradesInLine: (n: number) => `In line with the others, over ${n} ${n === 1 ? "idea" : "ideas"}.`,
    gradesApart: (lean: string, n: number) =>
      `${lean} than the others on the same ideas, over ${n} ${n === 1 ? "idea" : "ideas"}.`,
    /** Under what the letters mean: how one is made of many (`combineOfficeVote`: a half each, and every grader by their own scale). */
    lettersFrom:
      "One letter is made from everybody’s. The judges count for half and the agents for half, and whoever is always strict is evened out.",
    gradesAre:
      "AI opinions. Each idea gets two: how original it is, and how well it fixes the problem it is for. They are never added up.",
    wordRound: "One go at it: everybody writes an idea, the others argue and grade, and you rate.",
    wordAis:
      "The AIs that run the agents. Each has its own building in the town, with its own agents. Ollama is free and runs on your computer. The others are services you connect.",
    wordLevel:
      "Agents earn points from ideas, critiques and awards. A higher level doesn’t change their grades.",
    wordHabit:
      "A line somebody is told before they write or grade, such as \u201cPick the idea nobody else in the room would\u201d.",
    wordSave:
      "A saved idea waits in Saved. A rejected one goes grey in your list, with a small cross. Press again to undo either.",
    wordTry:
      "Something small you do yourself, with real people, before you build an idea. Press Said yes or Said no for each person, and it says whether to build it.",
    wordSeason: "Ten rounds. The AI whose ideas did best wins it.",
    wordAway:
      "You can close the window, and the round still finishes. If the computer sleeps, the round waits and then goes on. If you shut down, it stops, and the finished ideas are kept.",
    welcomeFirst: "Each of them writes you an idea, like this one.",
    tryName: "Plant Sitter",
    tryLine: "Your neighbour gets a text when your plants need water and you’re away.",
    tryThen: "Then you see how other AIs graded it.",
    tryAfter: "The grades come after your answer, so they can’t sway you.",
    learnsNot: "Doesn’t learn from your words",
    learnsMaybe: "May learn from your words",
    criticsAre: "Agents who argue against each idea before it is graded",
    revisionsAre: "How often an idea is changed after that",
    noJudgesYet: "No judge yet. They come with the AIs you connect.",
    itsLast: (rounds: number) => `Its last ${rounds} rounds`,
    lastRounds: (rounds: number) => `Last ${rounds} rounds`,
    practiceOnly: "Practice: these ideas won’t answer your question.",
    judgesOnlyGrade: (share: number) =>
      share === 50
        ? "Judges only grade. Half of every grade is theirs, the other half comes from your agents."
        : `Judges only grade. ${share}% of every grade is theirs, the rest comes from your agents.`,
    keptForLater: "Kept for later. It is asked when you start a round with the box empty.",
    mayLearn: "May learn from it",
    keepsFailing: "Keeps failing",
    pretend: "Pretend answers",
    peopleCount: (n: number) => (n === 1 ? "1 agent" : `${n} agents`),
    nobodyLeft: "Nobody is left to write",
    /** Practice, on Usage. */
    addInPractice: "Practice mode has the practice AI only.",
    someHarsher: "Some graders are harsher than others. The final grades even that out.",
    tooFewToSay: "Too few grades to say",
    inLine: "In line with the others",
    ofALetter: (n: string, harsher: boolean) => `${n} of a letter ${harsher ? "harsher" : "kinder"}`,
    andByOthers: (n: number, people: number) =>
      `and ${n} by ${people === 1 ? "one other" : `${people} others`}`,
    typicalIs: "The middle grade of a person’s rated ideas",
    savedNone:
      "Nothing here yet. Press the bookmark beside an idea you’d really build, and it waits here to be tried out.",
    tryBuild: "Build it.",
    tryDrop: "Drop it.",
    tryBetween: "Your call.",
    tryTally: (yes: number, no: number, of: number) =>
      `${yes} yes, ${no} no, of ${of} ${of === 1 ? "person" : "people"}`,
    nobodyAsked: "Nobody asked yet",
    howManyYes: "How many people have to say yes before you build it?",
    yesMeans: "It worked: this person did what “Build it if” says",
    noMeans: "It didn’t work for this person",
    howYouTry: (title: string) => `Try out ${title}`,
    setBefore: "Once you count the first person, it can’t be changed any more.",
    hopedFor: "It did what the idea hopes",
    buildItIf: "Build it if",
    sayYes: "say yes",
    dropFewer: "Drop it if fewer than",
    doIt: "do",
    ofWord: "of",
    pickFour: "Pick up to four.",
    noneGiven: "None given",
    whichFirst: "Which would you try first?",
    changedSince: "Of the first draft, changed since",
    andWord: "and",
    copyBriefHint: "The whole idea as text, to paste into a coding AI such as Claude Code",
    rejectAsk: (title: string) => `Reject ${title}?`,
    foundAt: (ai: string) => `by ${ai}`,
    foundBy: (person: string) => `by ${person}`,
    foundIn: (round: string) => `from ${round}`,
    foundWith: (text: string) => `with “${text}”`,
    foundIdeas: (n: number, from: string) => `${n} ${n === 1 ? "idea" : "ideas"} ${from}`,
    foundUngraded: (n: number, from: string) => `${n} ${n === 1 ? "idea" : "ideas"} without grades, ${from}`,
    foundMore: (n: number) => `${n} without grades`,
    foundWaiting: (n: number, alone: boolean) =>
      `${n} ${alone ? `${n === 1 ? "idea" : "ideas"} ` : ""}not rated yet`,
    moreOnceRated: (n: number) =>
      `${n} more ${n === 1 ? "shows here once you’ve rated it." : "show here once you’ve rated them."}`,
    noIdeaHas: (text: string) => `No idea has “${text}”`,
    gradesShowThen: "Their grades show once you’ve rated them",
    /** The same, in a column as wide as "Round 24". */
    rateToSee: "Rate them to see grades",
    noIdeasLine: "Ideas come from a round. Each shows here once you’ve rated it.",
    notAverage:
      "Not a plain average: a B counts for less from somebody who gives nearly everything a B, and the judges together make up half.",
    arguedDraft: (who: string) => `${who} argued against`,
    arguedIdea: (who: string) => `${who} argued against it`,
    thenChanged: (who: string) => `${who} then changed it`,
    keptAsWas: (who: string) => `${who} kept it as it was`,
    firstStands: "The first draft stands",
    betweenYours: "In between is your call.",
    anotherTry: (title: string) => `Another test of ${title}`,
    onNow: (n: number) => `Round ${n}, going on now`,
    yesNoLater: "You say Yes or No once the round is done",
    ideaRejected: (title: string) => `${title} rejected.`,
    ratedOf: (n: number, of: number) => `${n} of ${of} rated`,
    ideaSaved: "Saved.",
    ideaUnsaved: (title: string) => `${title} unsaved. It’s still under Ideas.`,
    unsaveCounting: (done: string) =>
      `You are still trying it out, ${done}. Your count is kept, in case you save it again.`,
    askedSoFar: (n: number, of: number) => `and asked ${n} of ${of} people`,
    ideasUnsaved: (n: number) => `${n} ideas unsaved. They are still under Ideas.`,
    unsaveAsk: (title: string) => `Unsave ${title}?`,
    saveNamed: (title: string) => `Save: ${title}`,
    savedNamed: (title: string) => `Saved: ${title}`,
    rejectedNamed: (title: string) => `Rejected: ${title}`,
    shortRequests: "requests today",
    shortTokensDay: "tokens today",
    shortDay: "today",
    shortRound: "in the last round",
    shortCallsRound: "in the last round",
    shortTokensRound: "tokens in the last round",
    shortCallsHour: "in the last hour",
    shortCallsWeek: "in 7 days",
    closeTowerAsk: (people: number) =>
      `${people === 0 ? "Nobody works there." : people === 1 ? "The one agent who works there leaves." : `The ${people} agents who work there leave.`} Its ideas, grades and requests stay. It can’t be opened again.`,
    closedLine: (name: string) => `${name} is closed.`,
    noCallsYet: "No requests yet",
    needsThree: "Grades need 3 rated ideas",
    noIdeasBy: "No ideas yet",
    /** Somebody all of whose ideas were the same as another's: those are counted nowhere. */
    onlySame: (n: number) =>
      n === 1
        ? "Their idea was the same as another’s, so it isn’t counted"
        : `Their ${n} ideas were the same as others, so they aren’t counted`,
    nobodyHere: "Nobody by that name works here.",
    // New round (decision 565).
    gradesToo: (towers: string, n: number) => `${towers} ${n === 1 ? "grades" : "grade"} the ideas too.`,
    // Rounds (decision 561).
    worthBuilding: (title: string) => `Is “${title}” worth building?`,
    trustYes: (agreeing: string, pairs: number, rounds: number) =>
      `So far, yes. They put ${agreeing} of ${pairs} pairs of ideas in your order, over ${rounds} rounds, and the outside judges agree with them as well.`,
    trustTested: (n: number, beat: number, of: number) =>
      beat === 0
        ? `Not yet. Tested on ${n} real launches, no judge clearly beat a simple guess.`
        : `Not yet. Tested on ${n} real launches, ${beat} of ${of} judges beat a simple guess.`,
    trustUntested: "No judge here has been tested yet.",
    trustOwner: (agreeing: string, pairs: number, more: number) =>
      `Not yet. So far they put ${agreeing} of ${pairs} ${pairs === 1 ? "pair" : "pairs"} of ideas in your order. Rate ${more} more ${more === 1 ? "round" : "rounds"} to know.`,
    trustFew: (agreeing: string, pairs: number, need: number) =>
      `Not yet. So far they put ${agreeing} of ${pairs} ${pairs === 1 ? "pair" : "pairs"} of ideas in your order. It takes ${need} pairs to know.`,
    trustNoBetter: (agreeing: string, pairs: number, rounds: number) =>
      `No. They agree with you no better than chance: ${agreeing} of ${pairs} pairs of ideas in your order, over ${rounds} rounds.`,
    trustBetter: (agreeing: string, pairs: number, rounds: number) =>
      `They agree with you more often than chance: ${agreeing} of ${pairs} pairs of ideas in your order, over ${rounds} rounds. The outside judges don’t bear them out yet.`,
    trustRate: "Rating your own rounds shows whether they agree with you.",
    // A round nobody could grade (decision 591): what still counts, and the grading tried again.
    gradingAgain: "The graders have them again. It can take a few minutes.",
    stillNobody: (why: string | null) => `Nobody could grade it this time either.${why ? ` ${why}` : ""}`,
    judgeLeftOut: (ai: string) => `${ai} is left out, so it doesn’t grade`,
    roundNotHere: "That round isn’t in this town. This is the newest one.",
    seasonNumber: (n: number) => `Season ${n}`,
    seasonUnderRounds: "Its report is under Seasons.",
    runHitLimit: (tower: string, why: string) => `${tower}: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`,
    feedNone: "Nothing has happened yet.",
    // ── Rounds, in the new look (decision 575) ──
    roundOn: (n: number, day: string) => `Round ${n}, ${day}`,
    youAskedFor: (what: string) => `You asked for “${what}”.`,
    skipNone:
      "Your ratings show whether the AIs agree with you, and that only works before you see their grades. You can still rate them afterwards.",
    skipSome: (n: number) =>
      `Your ${n === 1 ? "rating still counts" : `${n} ratings still count`}. Any you give after this won’t show whether the AIs agree with you.`,
    /** A winner whose two letters are lower than another's looks like a mistake: why, in one line. */
    // At the end of a running round's row (`runrows.ts`): how far that idea is.
    runWritten: "Written",
    runImproving: "Being improved",
    runImproved: "Improved",
    runGradedBy: (n: number, of: number) => `Graded by ${n} of ${of}`,
    runGraded: "Graded",
    runSame: "Same as another",
    runNothing: "No idea came",
    runNoAnswer: "No answer",
    runWaits: "Waiting",
    minLeft: (n: number) => (n <= 1 ? "Under a minute left" : `About ${n} min left`),
    phaseWriting: "Writing",
    phaseImproving: "Improving",
    phaseGrading: "Grading",
    soManyOf: (n: number, of: number) => `${n} of ${of}`,
    stopWriting: (inSo: number, rest: number) =>
      `${inSo === 0 ? "No idea is in yet." : inSo === 1 ? "The idea already in is kept, without grades." : `The ${inSo} ideas already in are kept, without grades.`}${rest > 0 ? ` The other ${rest} won’t be written.` : ""}`,
    stopGrading: "The ideas are kept, without grades.",
    stopGraded: "The ideas and their grades are kept.",
    stopRunToo: (n: number) =>
      n === 1 ? "The round after it won’t start either." : `The ${n} rounds after it won’t start either.`,
    howWrite: "AI agents write",
    howWriteLine: (n: number, local: string | null) =>
      `${n} agents, run by ${local ? `${local} on this computer` : "the AIs you connect"}, each write an idea. Another agent argues against it, and the writer improves it.`,
    howGradeLine:
      "Other agents, and judges who only grade, give each idea two grades: how original it is, and how useful.",
    howGrade: "Others grade",
    howDecide: "You decide",
    howDecideLine:
      "You say which are worth building before you see a grade. Then save the best and try one out on real people.",
    noRoundsLine: "Each round gives you new ideas to build.",
    noIdeasCameIn: "No ideas came in",
    andMoreNames: (names: string, more: number) => `${names} and ${more} more`,
    feedRoundStarts: (n: number) => `Round ${n} starts`,
    feedRoundDone: (n: number) => `Round ${n} done`,
    feedRoundTied: (n: number) => `Round ${n} done, no clear winner`,
    feedRoundWon: (n: number, title: string) => `Round ${n} done, “${title}” comes first`,
    feedRoundEmpty: (n: number) => `Round ${n} done, no idea was graded`,
    feedRoundStopped: (n: number) => `Round ${n} stopped early`,
    feedSatOut: (tower: string) => `${tower} sits this round out`,
    feedWrote: (who: string, idea: string) => `${who} wrote ${idea}`,
    /** "Groq turned the requests down"; what the app has no words for stands after a colon. */
    feedProblem: (tower: string, why: string) => `${tower}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`,
    feedCallFailed: "A background request failed",
    // Why something stopped, in a few words (`plainstop.ts`).
    whyBuild: "Test allowance used up",
    whyDay: "Daily limit reached",
    whyRate: "Too many requests at once",
    whyWaits: "Waiting a moment",
    whyPlan: "Your plan’s limit reached",
    whyLimit: "Your own limit reached",
    /** The same, once that limit is gone: "No limit" stood beside it. */
    whyLarge: "Request too large",
    whyKey: "Key refused",
    whyNoKey: "No key",
    whyModel: "Model not found",
    whyCredit: "Out of credit",
    /** Anthropic takes other apps from "extra usage" for some plans (629). */
    whyExtra: "Not covered by your plan",
    whyNoPlan: "Signed in without a plan",
    whyForm: "Unreadable answer",
    whyDown: "Service down",
    whyReach: "Not answering",
    whySlow: "Too slow to answer",
    whyPrivate: "Not for a private round",
    unsavedOne: (what: string) => `You changed ${what}.`,
    // What a form with unsaved changes holds, in "You changed …".
    unsavedFocusLists: "what you wrote about yourself",
    unsavedTry: (idea: string) => `how you’ll try out ${idea}`,
    unsavedFocusWords: "the note to every writer",
    unsavedProfile: "what you wrote about yourself",
    unsavedKey: (name: string) => `the ${name} key you typed`,
    unsavedMany: "You changed more than one thing on this page.",
    unsavedMixed:
      "You changed more than one thing on this page. What starts something is kept as a draft, and the rest is saved.",
    draftOne: (what: string) => `You haven’t finished ${what}. Nothing is started or fixed.`,
    draftMany: "You haven’t finished more than one thing on this page. Nothing is started or fixed.",
    buildHandsOn: "Goods, premises or somebody’s own work, each time. A coding AI builds only the software.",
    buildGated:
      "Payment services look hard at this kind of business, or it holds private data. Try it without payments or that data first.",
    buildPayments: "It takes payment inside the product. Try it with a payment link first.",
    buildServices: "It relies on more than two other services, and a build often gets stuck on one of them.",
    buildCrowd: "It needs a crowd before it helps anyone. The first version has to work for one person.",
    buildData: "It needs data from a service that may not give it. Check that first.",
    buildLongSale: "Its buyers sign slowly, so a first try takes months.",
    buildCopied: "Copied, with its first test. Paste it into Claude Code, or another AI that writes code.",
    // The tab, the window list and a screen reader's first words: the page, then the app (WCAG 2.4.2).
    pageTitle: (page: string) => `${page}: Idea Tryouts`,
    // The town home and its HUD (research 31).
    // Beside the bar towards the next level (decision 431): the count, where points come from, and
    // any real-world steps the level also needs.
    pointsRound: "A round",
    pointsBuilding: "A finished building",
    pointsSeason: "The end of a season",
    pointsTest: "An idea tried out on real people",
    pointsOutcome: (weeks: number) =>
      `What became of it ${["none", "one", "two", "three", "four"][weeks] ?? weeks} ${weeks === 1 ? "week" : "weeks"} later`,
    // A message in the town: one line, about eight seconds, then the tower's own sign and panel say it (decision 554).
    signOld: "Not up to date",
    statusConnecting: "Connecting.",
    statusConnectingSlow: "Still connecting. If this stays, reload the page.",
    townMapLabel: (name: string, towers: number, buildings: number, running: boolean) =>
      `${name}: ${towers} ${towers === 1 ? "tower" : "towers"}, ${buildings} ${buildings === 1 ? "building" : "buildings"}.${running ? " A round is running." : ""}`,
    // Work no agent owns, on a tower's sheet (decision 305): the staff read "Idle" while it runs.
    // In a person's panel in the town: the tower's name follows as a link with its colour.
    // A tower whose model runs on this computer never orders from the pizzeria.
    // A sheet's orders: a steady line for each tower, and each order only when asked for (decision 447).
    // One scooter: the call it carries. Never a score or a cost in money.
    // The pizzeria is closed to a tower a usage limit has stopped, until the limit clears.
    pizzeriaClosedTo: (ai: string) => `No pizza for ${ai}`,
    pizzeriaClosedSeveral: (ais: number) => `No pizza for ${ais} AIs`,
    pageOpening: "Loading…",
    townOpeningLong: "Still loading: the graphics card is getting the town ready.",
    // The question before the 3D town on a computer it was slow on (decision 425): what was measured, on what.
    slow3dWhy: (fps: number) =>
      `It ran at about ${fps} frames a second here, and needs 30 to move smoothly. The 2D map shows the same town.`,
    flatBecauseSlow: "3D ran too slowly here, so this is the 2D map",
    slow3dSoftware:
      "This browser draws 3D without a graphics card, so it may take minutes to open. The 2D map shows the same town.",
    flatBecauseStopped: "The 3D town stopped, so this is the 2D map",
    // The 2D map is one fixed view: nothing to move, so its line says only how to open a thing.
    townKeys:
      "Drag or use the arrow keys to move the view. Right-drag or Shift-drag to turn and tilt, or tilt with Shift and the up or down arrow. Plus and minus zoom, and Home resets the view. View lists everything in town.",
    percentDone: (n: number) => `${n}%`,
    askHint: "A problem, a kind of customer or a place. Or leave it empty.",
    // Sleep and closing (decision 556). Minutes, or null for never.
    keepAwakeHint: "The screen stays on too",
    /** When it goes to sleep, left alone or by its lid. Hibernating is sleep to whoever waits for a round; shutting down isn't. */
    sleepsWhen: (minutes: number | null, lid: "nothing" | "sleep" | "hibernate" | "shutdown") => {
      const alone = minutes === null ? "never" : `after ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
      if (lid === "nothing") return alone;
      if (lid === "shutdown")
        return `${alone}, ${minutes === null ? "but" : "and"} closing the lid shuts it down`;
      return minutes === null ? "when you close the lid" : `${alone}, or when you close the lid`;
    },
    sleepsBoth: (mains: string, battery: string) => `Plugged in: ${mains}. On battery: ${battery}.`,
    sleepsFirst: (minutes: number) =>
      `Left alone, this computer sleeps after ${minutes} ${minutes === 1 ? "minute" : "minutes"}. The round waits, and goes on when it wakes.`,
    nobodyGrades: "Nobody would grade these.",
    // Beside Start: a tower that is ticked and left out all the same was said only in a fold.
    andMore: (n: number) => `, and ${n} more`,
    // Work pages count tokens; pizzas stay in the town, where a scooter carries them (research 54, item 3).
    /** A tower in the estimate only because a judge of the jury sits on it. */
    // A provider's own text, kept in brackets after the app's words, can run to an address cut off
    // mid-way (Gemini's quota message): the line keeps the app's words only (decision 371).
    // Several towers for one reason, in one line (the estimate on Briefs).
    // "Graders put A above B in n of N resamples" (research 72's table, recommendation 5): a
    // probability of superiority over resamples, as counts (Kim, Hofman & Goldstein 2022; van der Bles
    // et al. 2019). The note says what it is not: the chance an idea is better (research 72, must not).
    // Too few graders for the resamples to mean anything (research 72, statistics 5); the floor stated.
    revertedNote: "Improved, it was almost the same as another idea, so the first draft was graded.",
    flaggedNote: "Part of it was written for the graders. They saw the idea without it.",
    // The one model-stated part, labelled as such (research 73; Madsen et al. 2024).
    /** Under the line a dotted word stands in, once it is pressed. */
    markWorld: "Same wording as your background",
    markSeed: "Same wording as what was dealt by chance",
    markCard: (who: string) => `Same wording as ${who}’s own notes`,
    markLesson: (who: string) => `Same wording as a lesson ${who} learned`,
    pitchInvented: "Names and figures are the writer’s own example",
    // What the rules find missing in a problem-first pitch (decision 197). A check, not a grade.
    // How the submitted candidate was picked (decision 199).
    mockIdea: "A practice idea, never counted in real rankings.",
    // A plan window's figure, and the quiet line under its bar (the owner, 2026-12-20; decision 436).
    // What the marks on the plan's bars are and where they are set (decision 436).
    backAtTime: (time: string) => `until ${time}`,
    privateGoesNowhere:
      "No AI here may see a private question. Connect one that doesn’t learn from your words.",
    /** The tag for a key on trial terms, as a reader knows it. */
    // Its terms let it improve its models with what it is sent, which is what the other tag says too.
    realOff: "Real providers are switched off for this run. Local and practice AIs still play.",
    testStopped: "Stopped. The answers it has are kept",
    testOk: (message: string) => `Connected. ${message}`,
    testFailed: (message: string) => `Connection failed. ${message}`,
    towerStopped: (message: string) => `It is stopped. ${message}`,
    notReopened: (message: string) => `Not reopened. ${message}`,
    hoverPlot: (name: string, status: string) => `${name}. ${status}`,
    // On a 2D map plate, where a tower's roof has little room.
    roundLabel: (n: number) => `Round ${n}`,
    marksFirstNote: "Until you’ve rated every idea in the round",
    // The Agents page.
    /** Of all the checks asked, so that the parts said after it add up to it. */
    // Out of the ideas the same judges checked, not of every idea on the brief.
    // With where the true share could be: 3 of 5 is 23% to 88% (decision 486).
    // The checks are filled by judges on this computer alone: a cloud key adds none (docs/providers.md, rule 3).
    // Only where the judge is measured (or the round is practice): an unmeasured judge's answers rank nothing.
    // A podium card's graders fold under one line (the audit of 2026-12-21).
    // Opus polish session: the evidence job beside the round estimate (decision 107).
    // Opus polish session: the full customer panel on request (decision 106).
    // Opus polish session: a notebook's lesson history (decision 108).
    // A key saved here opens its tower at once (decision 428); one written into .env by hand is read at
    // start-up. A private brief goes to a no-training cloud tower too (Groq), so this says which.
    // A key typed in Settings (decision 428): where it is kept, and which key is held.
    clearCallsAsk:
      "What was asked and answered can’t be shown again. Your ideas and grades stay. The daily copies of your town hold it until five newer ones are made.",
    removeKeyAsk: (name: string) => `${name}’s agents stop writing until there is a key again.`,
    removeBriefAsk: "To ask it later, type it again.",
    runStopping: "The run stops after this round.",
    saved: "Saved.",
    fileClosed: (name: string, typed: boolean) =>
      `${name} is no longer on staff, so their file closed.${typed ? " What you had typed there wasn’t saved." : ""}`,
    // The same line on Idea board, which can show any round (decision 516).
    welcomeWhat:
      "The agents in this town are AI. They think up things you could build, and you pick the good ones.",
    welcomeAsk: "A problem, a kind of customer or a place. Or leave it empty.",
    welcomeReal: "Next you see how long it takes. Nothing starts until you press Start round.",
    welcomeLooking: "Looking for an AI on this computer.",
    welcomePractice: "No AI is connected yet. First a practice round shows you how it goes.",
    stepOf: (n: number, of: number) => `${n} of ${of}`,
    keyRemoved: (name: string) => `The ${name} key has been removed.`,
    /** Claude goes back to the plan when its key goes: nobody is left paying by a key they took out. */
    removeClaudeKeyAsk: "Claude goes back to your plan.",
    startMenuIs: "Find Idea Tryouts there, like any other program",
    inStartMenu: "Idea Tryouts is there",
    payPlan: "My Claude plan",
    payKey: "My API key",
    payKeyCosts: (round: string, day: string) =>
      `Anthropic bills you for each request. Claude stops at ${round} a round and ${day} a day.`,
    payBySignIn: "The one Claude Code is signed in with",
    feedTimes: (n: number) => `${n} times`,
    checksQueued: "The checks start when the ones running now finish.",
    newMark: ", new",
    runMark: ", rounds in a row",
    roundMark: ", a round is running",
    dueMark: ", a date has come",
    betweenRounds: "Several rounds in a row: the next one is about to start.",
    // A run asked to stop while nothing played, and one that waits for something (a night run without Ollama).
    runEnding: "Several rounds in a row: stopping.",
    runWaiting: (why: string) => `Several rounds in a row: ${why}`,
    roundWaitsOn: (ais: string, computer: boolean) =>
      computer
        ? "Waiting for your graphics card."
        : `Waiting for ${ais}, which may answer only a few times a minute.`,
    signWaits: (ais: string) => `Waiting for ${ais}`,
    slowerThanUsual: (ais: string, n: number) =>
      `Waiting for ${ais}, which ${n === 1 ? "is" : "are"} slower than usual.`,
    roundOnNow: (n: number) => `Round ${n} is running.`,
    // What the estimate button says while the estimate is worked out: a status, not an action (decision 434).
    // A tower stopped by its provider's own limit (decision 437): no button, the reset does it.
    // A keyless tower's panel: the key is typed in Settings now (decision 428).
    // A tower still to come: its building site's panel, where the key is typed (decision 450).
    // The panel of an AI that was never connected, in the town.
    // A provider's own words end with the button of a tower that stands; here it is this one.
    // Stops the app can't see the end of (decision 539).
    phonesFull: (n: number) => `${n} phones are paired, which is the most. Remove one to pair another.`,
    // What a provider that staffs no tower is for (the audit of 2026-12-21: "used by no tower" was
    // wrong for Cloudflare and Cohere, whose judges the measures use).
    chanceValue: (n: number) => `${n}%`,
    ownIdeaHint: "The judges on this computer grade it with the others. Nothing tells them it is yours.",
    ownIdeaNoGrade:
      "It gets no grade this time. Only judges on this computer may read it, and none is running.",
    ownIdeaPlace: (below: number, above: number, of: number) => {
      const how = (n: number): string =>
        of === 1
          ? "the round’s one idea"
          : n === of
            ? `all ${of} of the round’s ideas`
            : `${n} of the round’s ${of} ideas`;
      return below > 0
        ? `More useful than ${how(below)}`
        : above > 0
          ? `Less useful than ${how(above)}`
          : "As useful as the round’s ideas";
    },
    ownIdeaNoWriter: "Not graded: Ollama wasn’t running, so nothing on this computer could grade it.",
    ownIdeaRewriteFailed: "Not graded: the AI that puts it into the judges’ form left parts out.",
    ownIdeaNoJudge: "Not graded: no judge on this computer was free to grade it.",
    ownIdeaJudgesFailed: "Not graded: the judges on this computer gave no grade for it.",
    /** A correlation's 90% range, on the Agents page. */
    /** Every tower a run will use is named, with its calls: it said "local" and spent a cloud tower's day. */
    // "Not yet measured" for no data, never "50/50" (IPCC); the count, not an adjective (Schneider et
    // al. 2021; research 72, communication 5).
    // A concordance count, numbers beside words (van der Bles et al. 2019); the range named by its
    // probability (VIM 2.36). Under the app's own floor (decision 208) the range isn't given: "too few
    // to measure", with the floor stated (Koo & Li: cut-offs are the app's own, so it says them).
    // An exact p-value, named by its test (APA 7th edition: report exact p; research 72, statistics 1). On the Lab
    // page only, beside the range; never read as the chance the office vote is right.
    // What the letters mean (research 98): the levels are `LEVELS` in the shared package, beside the rubric.
    copiedReason: "This grader copied an example instead of giving a reason.",
    phoneHint: "Over your own private Tailscale link. It can’t see or change keys, settings or history.",
    phoneAddressHint: "The one Tailscale prints. It ends in .ts.net.",
    phoneKeepHint: "So your phone can still reach it. To close it for good, turn this off first.",
    phoneScan: "Point your phone’s camera at the code and open the page.",
    phoneCodeLasts: "It works once, for 5 minutes.",
    phoneCodeOver: "That code no longer works. Press Pair a phone for a new one.",
    phonePaired: "Your phone is paired.",
    phoneUsed: (paired: string, used: string) => `Paired ${paired}. Last used ${used}.`,
    removePhoneAsk: "It can’t reach your town any more. You can pair it again.",
    /** For who hears the page: the 2D map's own name says how it is used. */
    mapMoves: "The whole town at once. Press a building to see who works there.",
    phoneAccountHint: "Only phones signed in to it get an answer.",
    replaceTypedAsk: "It takes the place of what you typed.",
    removeNoteAsk: (text: string) => `“${text}” goes for good.`,
    phoneCountLine: (label: string, yes: number, of: number) => `${label}, ${yes} of ${of}`,
    callsKept: "The last 2,000 requests with their answers, on this computer only",
    callLoading: "Loading…",
    callNotKept:
      "This request’s text isn’t kept. The app keeps the last 2,000, and clearing the history forgets them all.",
    callHeldout: "Outside judges’ prompts are never shown.",
    callNoAnswer: "No answer came back.",
    callTry: (n: number) => `Try ${n}`,
    callsFiltered: "Nothing like that in the last 2,000 requests",
    seconds: (n: string) => `${n} s`,
    // With the setting already on, only the step left is said (decision 370).
    /** Under the lists that leave them out (decision 494). */
    // Once Stop is pressed, under "Stopping": who hasn't let go yet.
    stillFinishing: (ais: string, many: boolean, n: number) =>
      `${ais} ${many ? "are" : "is"} still finishing ${n === 1 ? "one answer" : `${n} answers`}.`,
    roundStopped: (n: number, ideas: number) =>
      `Round ${n} stopped, with ${ideas === 0 ? "no ideas" : ideas === 1 ? "1 idea" : `${ideas} ideas`}.`,
    // At the window's foot, once, when a round ends while another page is open; the mark beside Round stays (decision
    // 522). Saying nothing lost two of the four new people of 2026-12-23.
    ideaNotHere: "That idea isn’t in this town. The link may be from another town, or cut short.",
    // Beside the lab's lines of dots (the playtest of 2026-12-22: nobody could say what a dot was).
    // Typing stops at a field's limit: say so, or the letters just don't appear.
    fieldCut: (max: number, lost: number) =>
      `This takes ${max} characters, so the last ${lost} were left out.`,
    fieldFull: (max: number) => `That is as long as this can be: ${max} characters.`,
    // Research 72, recommendation 6. Agreement, never accuracy (VIM 2.15) or reliability of one idea
    // (de Vet 2006); no "fair" or "substantial" (Koo & Li 2016); the range named by its probability
    // (VIM 2.36), from a jackknife over rounds (Hughes, arXiv 2210.13265).
    // Takes `opensList(items)`: "New at this level: the office ring and street names."
    focusAiBuildNote: "One person could build it with an AI coding tool in about a month.",
    focusSoftwareNote: "Any size, for a phone or a computer.",
    focusLocalNote: "A shop, a trade or a service in one town.",
    focusAnythingNote: "",
    focusWorldsNote: "",
    focusWorldsEmpty: "The app knows nothing about you yet.",
    focusTopicFull: (max: number) => `Up to ${max} topics. Remove one to add another.`,
    queuePrivate: "Private",
    // Decision 77: one agent a tower drafts without its notebook each season, as the control group.
    // In points: just under the bar also rounds to a C+.
    // The list of what waits for the owner, on Round (the playtest's recheck).
    leftLine: (name: string, round: number) => `${name}, left in round ${round}`,
    resultLine: (result: string) => `Result: ${result}, worked out from your numbers.`,
    resultIs: (result: string) => `Result: ${result}`,
    resultAsk: (result: string) => `Save this result: ${result.toLowerCase()}?`,
    resultAskBody: (numbers: string) => `${numbers}. It can’t be changed afterwards.`,
    // As the app comes: no judge is set up on a subscription or paid tower.
    pictureHint: "Automatic draws less when this computer falls behind",
    idleWatchHint: "It begins after two minutes, and ends when you touch something",
    buildingLine: (name: string, archetype: string, stage: string) => `${name}, ${archetype}. ${stage}.`,
    // On its own sheet, whose heading is the idea's name.
    fieldOfficeLine: (title: string, test: string, sign: string) => `${title}: ${test}. ${sign}.`,
    // Before the test site opens, ideas in testing are on My ideas (decision 418): no noticeboard.
    landmarkLine: (name: string) => `${name}, a landmark`,
    othersGoOn: "The others go on.",
    haveStopped: "have stopped.",
    sitsOut: (why: string) => `sits this one out: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`,
    mayClose: "You can close this window. The round still finishes.",
    todayIsTheDay: "Today is the day",
    roundsAfterThis: (n: number) => `${n === 1 ? "One more round" : `${n} more rounds`} after this one`,
    howFar: "How far the round is",
    doneWord: "Done",
    rateThe: (n: number) => (n === 1 ? "Rate the idea" : `Rate the ${n} ideas`),
    youSaidYesTo: (yes: number, of: number) =>
      `You said ${yes === 0 ? "no to all" : yes === of ? "yes to all" : `yes to ${yes}`}`,
    gradesAfter: "After the last one you see the grades, and can save the best.",
    saveHint: "Press the bookmark beside one you’d really build.",
    ideasNotGraded: "Ideas, not graded",
    ideasOf: (n: number) => (n === 1 ? "1 idea" : `${n} ideas`),
    nothingFromLead: "Nothing came from",
    stoppedPartLead: "stopped part-way.",
    practiceRound: "Practice: these answers are pretend, to show how a round goes.",
    practiceRate: "These ideas are pretend, to show how it goes. Say yes or no to each, then see the grades.",
    practiceGraded: "These answers were pretend. Connect an AI, and its agents write real ones.",
    pressToSee: "Press an idea to see why.",
    onlyOneIdea: "Only one idea came in. Say yes or no, then see its grades.",
    /** Beside a round's ideas to rate: where the rest of what was written has gone. */
    moreWereSame: (n: number) =>
      n === 1 ? "One more was the same as another." : `${n} more were the same as others.`,
    firstRate: "Say yes or no to each. Then you see how other AIs graded them.",
    nobodyCould: "Nobody could grade this round.",
    yesCounts: "Your Yes and No count all the same.",
    privateRound: (names: string) => `Private: only ${names} took part.`,
    gaveAnA: (n: number) =>
      n === 0
        ? "The AIs gave no idea an A for usefulness this time."
        : `The AIs gave ${n === 1 ? "1 idea" : `${n} ideas`} an A for usefulness.`,
    youSaidToThem: (yes: number, no: number, of: number) =>
      `You said ${
        of === 1
          ? `${yes > 0 ? "yes" : "no"} to it`
          : yes === of
            ? "yes to all of them"
            : yes > 0
              ? `yes to ${yes} of them`
              : no === of
                ? "no to all of them"
                : "yes to none of them"
      }.`,
    cameAhead: (idea: string) => `${idea} came out ahead.`,
    youStoppedAfter: (n: number, of: number) =>
      `You stopped it ${n === 0 ? "before any idea was written" : `after ${n} of ${of} ideas`}.`,
    youStoppedAll: "You stopped it before the grades.",
    closedAll: "Idea Tryouts was closed before the grades.",
    closedAfter: (n: number, of: number) =>
      `Idea Tryouts was closed ${n === 0 ? "before any idea was written" : `after ${n} of ${of} ideas`}.`,
    haveNoGrades: (n: number) => (n === 1 ? "It has no grades." : "They have no grades."),
    seasonBest: (ai: string) => `${ai}’s ideas did best`,
    seasonToRate: (rounds: number) =>
      rounds === 1 ? "Rate one more round to see who won" : `Rate ${rounds} more rounds to see who won`,
    seasonPlayed: (played: number, of: number) => `${played} of ${of} rounds played`,
    notSavedAfter: (n: number, of: number) =>
      `Nothing could be saved, so it stopped ${n === 0 ? "before any idea was written" : `after ${n} of ${of} ideas`}.`,
    ideasUngraded: (n: number) => (n === 1 ? "1 idea, not graded" : `${n} ideas, not graded`),
    ideasWait: (n: number) =>
      n === 1 ? "1 idea waits for your Yes or No." : `${n} ideas wait for your Yes or No.`,
    rateRound: (n: number) => `Rate round ${n}`,
    runsFirst: "is running. Its ideas show here once you’ve rated them.",
    stillGoing: "Still going",
    closedDown: "Closed",
    boughtUp: "Bought by another company",
    pointsOn: (n: number) => `${n} ${n === 1 ? "point" : "points"}`,
    testAsksOpinion:
      "It asks for opinions. People say yes and then don’t pay: ask for money, time or an introduction.",
    madeUpBy: (who: string) =>
      who === "" ? "Five real people tell you more" : `Played by ${who}. Five real people tell you more`,
    onePast: (n: string) => `One of the ${n} past launches on file is close to it.`,
    nonePast: (n: string) =>
      `None of the ${n} past launches on file is close. Search the web as well: that file is small.`,
    dealtWord: (t: string) => `the word “${t}”`,
    dealtField: (t: string) => `something from ${t}`,
    dealtChore: (t: string) => `a chore, “${t}”`,
    dealtRule: (t: string) => `a rule, “${t}”`,
    dealtWhy: "So that everybody’s ideas differ",
    writerKept: (who: string) => `${who} kept this one`,
    leastLike: "The one least like the town’s other ideas was kept",
    gradedByMany: (people: number, judges: number) =>
      `${[
        ...(people > 0 ? [`${people} ${people === 1 ? "agent" : "agents"}`] : []),
        ...(judges > 0 ? [`${judges} ${judges === 1 ? "judge" : "judges"}`] : []),
      ].join(
        " and ",
      )}. ${people + judges === 1 ? "They didn’t know" : "None of them knew"} whose idea it was.`,
    sameAsLead: "The same idea as",
    sameAsEnd: ", which came first.",
    notAskedYet: "The judges, made-up customers and past launches haven’t been asked yet.",
    checksTake: "A few minutes, on this computer",
    checkingNow: "Checking. This takes a few minutes.",
    nextIs: (title: string) => `Next idea: ${title}`,
    ideaBeforeIs: (title: string) => `Idea before: ${title}`,
    /** Where an idea's grades will stand, while its round waits for the owner's answers. */
    gradesLater: "They show once you’ve answered every idea of this round.",
    gradesReady: "You’ve answered every idea of this round.",
    answeredSoFar: (n: number, of: number) => `${n} of ${of} answered`,
    /** What somebody did in a round. */
    wroteLead: "Wrote",
    learnedIt: (text: string) => `Learned: ${text}`,
    learnedLater: (who: string) =>
      `What ${who} learned, won or reached in a round shows once you’ve rated it.`,
    /** Under an idea's letter that is lower than the one most graders gave: one of two reasons, whichever is so. */
    lowerUsual: (letter: string) => `${letter} is what they give most ideas, so it counts for less from them`,
    lowerJudges: "The judges make up half, and gave less",
    gradeFor: (who: string, letter: string, line: string) => `${who}, ${letter} for ${line}`,
    wonIt: (awards: string) => `Won ${awards}`,
    reachedLevel: (level: number) => `Reached level ${level}`,
    gaveN: (n: number, letter: string) => `${n} gave ${letter}`,
    aJudge: (name: string) => `${name}, a judge`,
    inTown: "In the town.",
    notGradedStop: "Not graded: the round was stopped.",
    notGradedNobody: "Not graded: no judge could.",
    fromDay: (day: string) => `From ${day}`,
    guessFirst: "Say it before you ask anybody. It can’t change afterwards.",
    testDue: (day: string) => `This was due on ${day} and has no result yet.`,
    quitDue: (day: string) => `You gave it until ${day}. Do you go on with it?`,
    outcomeDue: (day: string) => `It got its result on ${day}. What has happened to it since?`,
    daysAway: (n: number) =>
      n === 0
        ? "Today"
        : n === 1
          ? "Tomorrow"
          : n === 7
            ? "In a week"
            : n === 14
              ? "In two weeks"
              : "In a month",
    youSaid: (what: string) => `You said ${what}`,
    wouldTry: (name: string) => `You would try ${name} first.`,
    whichWhy: "Say so before you see the checks, so that they can’t sway you.",
    customersAre: (who: string) => `The customers are made up, played by ${who}.`,
    practicePeople: "These four are for practice. Connect an AI, and real ones move in.",
    gradesNeed: (n: number) =>
      `How the AIs grade a person’s ideas shows once you’ve said yes or no to ${n} of them.`,
    meetPeople: (n: number) => `${n === 4 ? "Four" : n} AI agents write your ideas and grade each other’s.`,
    noGradeYet: "No grade yet",
    ratedOfTheirs: (n: number, of: number) => `${n} of ${of} ${of === 1 ? "idea" : "ideas"} rated`,
    nobodyGradedYet: "Who is harsh and who is kind shows here after the first round.",
    nextTo: (people: number, ideas: number) =>
      `next to ${people} ${people === 1 ? "other" : "others"}, on ${ideas} ${ideas === 1 ? "idea" : "ideas"}`,
    staffCardOf: (name: string) => `${name}’s staff card`,
    stillToRate: (n: number) => `${n} still to rate`,
    nextPersonIs: (name: string) => `Next agent: ${name}`,
    whyOff: "Not running",
    whyMissing: "Not installed",
    whySignIn: "Not signed in",
    notAskedYetAi: "Not asked yet",
    answeredOf: (of: string) => `of ${of} answered`,
    ofItsRequests: "of its requests answered",
    requestsWord: "requests",
    requestsNoLimit: "requests, no limit",
    ofItsLimit: (of: string, tokens: boolean) => `of its ${of} ${tokens ? "tokens" : "requests"}`,
    tokensIn: (answers: string, n: number) => `tokens, in ${answers} ${n === 1 ? "answer" : "answers"}`,
    answersWord: "answers",
    spentIn: (answers: string, n: number) => `spent, in ${answers} ${n === 1 ? "answer" : "answers"}`,
    noLimitWord: "No limit",
    todayWord: "today",
    perDay: "today",
    perRound: "a round",
    perHour: "this hour",
    perWeek: "this week",
    perTokensDay: "tokens today",
    perTokensRound: "tokens a round",
    untilTime: (when: string) => `Until ${when}`,
    untilLow: (when: string) => `until ${when}`,
    notTriedSince: "not tried since",
    wasLimit: (name: string, was: string) => `${name}, was ${was}`,
    resetsAt: (when: string) => `Resets ${when}`,
    aboutLocal: (card: string | null) => `Free. Runs on this computer${card ? `, ${card}` : ""}.`,
    aboutFree: "Free, with a limit each day.",
    aboutPlan: "Uses your Claude plan.",
    aboutPaid: "Paid for each request.",
    aboutMock: "Pretend answers, to try the app.",
    helpRate: "It takes only a few a minute. Another model may take more.",
    helpForm: "The app couldn’t use what came back. Another model may do better.",
    helpLarge: "Another model may take longer requests.",
    helpLater: "It may be better later. Another model may do better.",
    helpDay: "Its free requests for today are used up.",
    helpOwnLimit: "It goes on by itself once your limit allows it.",
    helpOut: "It isn’t asked for anything until it takes part again.",
    helpOff: "Open the Ollama app, and it answers again by itself.",
    helpSignIn: "Sign in to Claude Code on this computer.",
    helpKey: "Check it, or",
    helpKeyNew: "paste a new one",
    helpModel: "Pick another one",
    helpCredit: "Its account needs money. Once it has some,",
    helpCreditOpen: "open it again",
    helpShow: "Show me how",
    helpExtra: "Anthropic charges extra for other apps on this plan. Leave Claude out, or",
    helpNoPlan: "Each request would cost money. You can",
    helpPay: "choose how to pay",
    helpBuild: "It answers again once the test allowance does.",
    waitsFor: (seconds: number) => `Waiting a moment, ${seconds} s`,
    takesPartNamed: (name: string) => `${name} takes part in rounds`,
    gradesKept: "The grades in it show once you’ve rated the round.",
    wholeFrom1: "A whole number, 1 or more",
    noAnswerLow: "no answer",
    closeRequest: "Close this request",
    openRequest: "Open this request",
    questionFirst: "Your question comes first.",
    usesYou: (you: number, build: number) =>
      `Uses ${[
        ...(you > 0 ? [`${you} ${you === 1 ? "line" : "lines"} about you`] : []),
        ...(build > 0 ? [`${build} ${build === 1 ? "group" : "groups"} to build for`] : []),
      ].join(" and ")}.`,
    nextQuestion: (text: string) => `Next: “${text}”`,
    thenQuestion: (text: string) => `Then: “${text}”`,
    fromPhone: (text: string) => `From your phone: “${text}”`,
    everyWriterGets: (text: string) => `Every writer also gets: “${text}”`,
    didntStart: (why: string) => `It didn’t start. ${why}`,
    wouldStop: (ai: string) => `${ai} would stop part-way, at its limit.`,
    tooFewLeft: (ai: string, left: number, needs: number) =>
      `${ai} has ${left === 0 ? "no requests" : left === 1 ? "1 request" : `${left} requests`} left today, and needs about ${needs}.`,
    tooFewEach: (ais: string) => `${ais} have too few requests left today to finish.`,
    turnOn: (ai: string) => `Turn ${ai} on`,
    turnOnPrivate: (ais: string) => `Turn on ${ais}: they don’t learn from your words.`,
    noPrivateAi: "No AI here may see a private question",
    lidOpen: "Leave the lid open and the computer plugged in.",
    aiPeopleCount: (n: number) => `${n} AI ${n === 1 ? "agent" : "agents"}`,
    upTo: (n: number) => `Up to ${n}`,
    upToEach: (n: number) => `Up to ${n} a round`,
    fromTo: (n: number, most: number) => `${n} to ${most}`,
    pretendEnd: ", pretend",
    aboutTime: (minutes: number) =>
      minutes < 1
        ? "Under a minute"
        : minutes < 120
          ? `About ${minutes} min`
          : `About ${Math.round(minutes / 60)} hours`,
    ofClaudeWeek: (pct: number) => `${pct}% of your weekly Claude limit`,
    costsMoney: (ai: string) => `${ai} costs money`,
    freeWord: "Free",
    roundsCount: (n: number) => `${n} rounds`,
    ownIdeaIs: "What it is, and who it is for",
    nightOnly: (ais: string, n: number) => `Only ${ais} ${n === 1 ? "writes" : "write"}, on this computer.`,
    notSaved: (why: string) => `Not saved. ${why}`,
    keyOf: (name: string) => `${name}’s key`,
    keyEnds: (end: string) => `Ends in ${end}`,
    keyThere: "There is a key",
    keyNotChecked: (name: string) => `Saved. ${name} couldn’t be reached to check it.`,
    modelGone: (name: string, model: string) =>
      `${name} no longer has ${model}. The one before is still in use.`,
    answeredIn: (seconds: string) => `Answered in ${seconds} s`,
    claudeWhere: "Set here what you chose for “Help improve Claude” in Claude’s own privacy settings",
    fullScreenIs: "The F11 key does the same",
    costsLocal: "Free, runs on this computer, no limit",
    costsPlan: "Uses your Claude plan",
    costsPaid: "Paid for each request",
    costsFree: "Free, with a limit each day",
    everyRoundStarts: "A round “From your background” starts from these. Each writer gets one line.",
    judgeLocal: (ai: string) => `Runs on ${ai}, on this computer`,
    nobodyWould: "Nobody would grade the next round",
    cleared: "Cleared",
    phoneStep1: "Put Tailscale on this computer and on your phone.",
    phoneStep2: "Sign in with the same account on both.",
    phoneStep3: (command: string) =>
      `Run “${command}” on this computer once. Never “tailscale funnel”: that puts it on the open internet.`,
    phoneStep4: "Type the address it prints below.",
    phoneStep5: "Pair the phone with the code that comes up.",
    unsavedAddress: "the address you typed",
    runsHere: "Runs on this computer",
    testRead: (n: number) =>
      `Each judge read ${n} real launches whose outcome is known, without being told it. This is how often it put one that went well above one that didn’t.`,
    testReads:
      "Each judge reads real launches whose outcome is known, without being told it. Then you see how often it put one that went well above one that didn’t.",
    guessSees: "The simple guess only sees things like the length of a title.",
    launchesFew: (n: number, need: number) => `${n} launches are too few to be sure: it takes ${need}.`,
    lastTook: (minutes: number) =>
      `The last time took ${minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} hours`}`,
    testTakes: (minutes: number) =>
      `It takes about ${minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} hours`}`,
    timeLeft: (minutes: number) =>
      minutes <= 1
        ? "Under a minute left"
        : `About ${minutes < 120 ? `${minutes} min` : `${Math.round(minutes / 60)} hours`} left`,
    testGoing: (percent: number) => `Testing, ${percent}%`,
    testReady: (percent: number) => `Getting the launches ready, ${percent}%`,
    testNeedsOllama: "The judges run on Ollama, and it isn’t running. Start it to test them.",
    ownIdeaWritten: "You, before the round’s ideas showed.",
    ownIdeaGraded: (n: number) =>
      `${n === 1 ? "1 judge" : `${n} judges`}, together with the round’s ideas. Nothing told them it is yours.`,
    ownIdeaLater: "Its grades come with the others.",
    cameIn: (ai: string, place: number) =>
      `${ai} came ${["first", "second", "third", "fourth", "fifth", "sixth"][place - 1] ?? `number ${place}`}`,
    noPicks: "No rounds were rated with Yes and No then",
    yourPicks: (yes: number, of: number) =>
      yes === 0 ? `You said no to all ${of} ideas` : `You said yes to ${yes} of ${of} ideas`,
    pointsOf: (n: number) => (n === 1 ? "1 point" : `${n} points`),
    pointsToward: (n: number, of: number) => `${n} of ${of} points`,
    updateByPage: "Download it from its page.",
    fitsYouIs: "The judges read these. Where an idea doesn’t fit you, its page says so.",
    privateProfileIs: "They still take part in rounds",
    townRound: (n: number, percent: number) => `Round ${n}, ${percent}%`,
    checkingIdeas: (n: number) => (n === 1 ? "Checking 1 idea" : `Checking ${n} ideas`),
    testingJudges: "Testing the judges",
    checksStopped: "The checks stopped. What they found is kept",
    aiStopped: (ai: string) => `${ai} stopped`,
    aiStoppedWhy: (ai: string, why: string) => `${ai} stopped: ${why}`,
    aisStopped: (n: number) => `${n} AIs stopped`,
    aiFails: (ai: string) => `${ai} fails most requests`,
    aiFailsWhy: (ai: string, why: string) => `${ai} fails most requests: ${why}`,
    aisFail: (n: number) => `${n} AIs fail most requests`,
    roundToRate: (n: number, ideas: number) =>
      `Round ${n} is done, ${ideas === 1 ? "1 idea" : `${ideas} ideas`} to rate`,
    roundOver: (n: number) => `Round ${n} is over`,
    townNow: (size: string) => `The town is now a ${size}`,
    no3dHere: "3D isn’t available on this computer.",
    slow3dHere: "3D ran too slowly here.",
    stopped3d: "The 3D town stopped. Choosing it again reloads the page.",
    software3d: "This browser draws 3D without a graphics card.",
    pictureSaved: "The picture is in your downloads",
    pictureFailed: "The picture couldn’t be made",
    watchStops: "Press any key to stop watching",
    sizeNow: "Your town now, at",
    atPoints: (points: number) => `At ${points} points`,
    nextAt: (points: number) => `Next, at ${points} points`,
    sizeAfterIs: (name: string, points: number) => `${name} at ${points} points`,
    /** What a size takes beside its points: ideas tried out, and what became of them. */
    sizeAlso: (tests: number, outcomes: number) => {
      const ideas = (n: number): string => (n === 1 ? "1 idea" : `${n} ideas`);
      if (tests === 0) return outcomes === 0 ? "" : `Also needs what became of ${ideas(outcomes)}`;
      const became = tests === 1 && outcomes === 1 ? "it" : String(outcomes);
      return `Also needs ${ideas(tests)} tried out${outcomes > 0 ? `, and what became of ${became}` : ""}`;
    },
    sizeBrings: (size: number) =>
      [
        "The buildings of your AIs, and the pizzeria",
        "Offices all around, and streets with names",
        "Homes and parks around the offices, and street lights",
        "The industrial edge, the data centre and the town hall",
        "A second main road, and a square with a centrepiece",
        "A small building for each idea you try out",
        "Taller buildings, and a stadium for the seasons",
        "The tallest tower in town",
      ][size - 1] ?? "",
    pointsSave: (n: number) =>
      `An idea you save, ${["none", "one", "two", "three", "four", "five"][n] ?? n} a season`,
    pointsAbout: "Telling about yourself, once",
    pointsHad: "Earned",
    pointsMost: (n: number) => `Rounds, buildings and seasons give ${n} a week at most.`,
    aiAtWork: (round: number) => `At work on round ${round}`,
    doesThink: "Thinking",
    doesArgue: "Arguing",
    doesHandedIn: "Handed in",
    usedOf: (used: string, of: string) => `${used} of ${of}`,
    usedNoLimit: (used: string) => `${used}, no limit`,
    stopUntil: (why: string, when: string) => `${why}, until ${when}`,
    pretendAnswers: "Only pretend answers",
    notConnectedYet: (costs: string) => `${costs}. It isn’t connected yet.`,
    noKeysInPractice: "Practice mode doesn’t use keys.",
    waitsForRound: "Waiting for a round",
    pageOf: (name: string) => `${name}’s page`,
    builtFor: (idea: string) => `Built for ${idea}`,
    beingBuilt: (percent: number) => `Being built, ${percent}% done`,
    triedOutNow: "You are trying it out.",
    pizzeriaIs:
      "Each time an AI is asked something, a scooter takes a pizza to its building. Ollama bakes its own, because it runs on this computer.",
    labIs: "The judges are tested here, on real launches whose outcome is known.",
    boardIs: "The ideas you are trying out on real people.",
    boardEmpty: "An idea you try out on real people gets a card here. None yet.",
    orderedBy: (who: string) => `${who} asked for it.`,
    orderThere: "It has arrived.",
    orderWaits: "It waits its turn.",
    orderRides: "It is on the road.",
    orderOut: (time: string) => `On the road for ${time}`,
    notInTown: "Not in the town any more",
  },
} as const;
