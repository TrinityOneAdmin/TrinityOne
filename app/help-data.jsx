// help-data.jsx — TrinityOne Help content (source: help-content.md), structured for layout.
// window.HelpData. Block types: p | list | steps | do | dont | rule | note | callout
window.HelpData = {
  intro: 'Short, friendly guides for getting set up and keeping your account safe. Take your time — and ask anyone at church if you’d like a hand.',
  articles: [
    {
      id: 'welcome',
      illo: 'shield',
      title: 'How TrinityOne keeps you safe & private',
      summary: 'TrinityOne is different from most apps — in a good way, and for a reason.',
      minutes: 4,
      blocks: [
        { type: 'list', items: [
          { lead: 'No account, no password, no email.', text: 'There’s nothing to sign up for and nothing to forget.' },
          { lead: 'Your phone holds a private “key” that is you.', text: 'It’s made for you automatically and stays on your phone. It’s how your church knows it’s really you.' },
          { lead: 'Use your name so your church recognises you.', text: 'No phone number or email — just a friendly name your church sees. You can keep it private if you’d rather.' },
          { lead: 'No company in the middle.', text: 'Not even we can read into your account or reset it for you.' },
        ] },
        { type: 'callout', tone: 'gold', text: 'Wonderful for privacy — but it means one thing is now yours to do: a short backup. The next guide is the most important one. Please read it.' },
        // WHY ANY OF THIS MATTERS. Asked for by the owner, 2026-08-03. A volunteer told only "we take privacy
        // seriously" has no way to judge which of our warnings to act on — so they treat the 12 words, the
        // unlock code and the backup file as equally optional admin. The concrete reason is the one thing that
        // makes the difference, and it has to be said NATION-NEUTRALLY (this product is not built for one
        // country's threat model) and WITHOUT OVERCLAIMING — a congregation that believes it is invisible when
        // it is not is worse off than one that knows exactly what is exposed.
        { type: 'p', text: 'Why do we make a fuss about all this? Most church apps ask for your email, keep your congregation’s list on a company’s servers, and expect you to trust that company for ever. For a lot of churches that is merely a bit sad. For some, it is dangerous.' },
        { type: 'p', text: 'In many places today, belonging to a church is not a private matter you can simply keep to yourself. A list of members is a list of people who can be visited. A record of who messages whom is a map of a congregation — who leads it, who is new, whose home it meets in. That information has cost people their jobs, their families and their safety. It does not have to be leaked deliberately: a company can be compelled to hand it over, a laptop can be taken, a phone can be examined at a border.' },
        { type: 'p', text: 'So TrinityOne is built so that your church holds its own information, and there is no company in the middle who could be asked for it. That is the whole reason it works the way it does — and the reason the small jobs we ask of you actually matter.' },
        { type: 'list', items: [
          { lead: 'Your 12 words, on paper.', text: 'Because there is no company holding a copy, there is nobody to ask for a reset. That is what keeps your account out of anyone else’s hands — and it is why losing the words means losing the account.' },
          { lead: 'A proper password on any backup file.', text: 'A backup file can be copied. If it is ever taken, whoever has it has as long as they like to guess at it — so a short code is not enough there, even though it is fine for locking your phone.' },
          { lead: 'Marking children correctly.', text: 'The rules that stop an adult messaging a child are only as good as the list of who is a child. Keeping it right is a safeguarding job, not a technical one.' },
        ] },
        { type: 'p', text: 'And the honest part: no app can make you invisible. Someone examining your phone can still tell you use TrinityOne and which congregation it follows. Whoever runs your church’s server can see who is a member, and that two people messaged each other, even though they cannot read what was said. If where you live makes that dangerous, talk to your leaders about running your own server — and read “How it works” below, which sets out plainly what is protected and what is not.' },
        { type: 'callout', tone: 'clay', text: 'None of this is meant to frighten you. Most of it is one evening’s work, once — write down 12 words, pick a decent password for a backup, and you are done.' },
        { type: 'tech', text: 'Your “key” is a standard cryptographic keypair (secp256k1 — the curve Nostr and Bitcoin use). The public half is your identity (your npub); the private half signs everything you post, so it can’t be forged. There’s no server-side account — “you” is simply that keypair on your device, which is why no one, us included, can read into or reset it.' },
      ],
    },
    {
      id: 'words',
      illo: 'paper',
      title: 'Your 12 words',
      summary: 'The single most important thing. Think of them as the only key to a safe.',
      minutes: 3,
      star: true,
      blocks: [
        { type: 'p', text: 'When you set up, the Study Bible shows you 12 little words — your “recovery phrase”.' },
        { type: 'callout', tone: 'clay', text: 'As long as you have these 12 words, you can always get back into your account — even on a new phone. There’s no “forgot password”, because there’s no password and no company holding a copy.' },
        { type: 'note', text: 'If someone loses their words and their phone, a steward can reconnect them: Members → find them → Reconnect. This moves their name and place in the church onto the key on their new phone, on the steward’s word that they are the same person. Their old private messages and any sealed care records stay unreadable — nothing can bring those back. The words on paper are still the real backup.' },
        { type: 'steps', label: 'What to do — once', items: [
          'When the app shows your 12 words, write them on paper, in order, by hand.',
          'Keep the paper somewhere safe at home — with important documents, or a safe.',
          'Optional: write a second copy and keep it in a different safe place.',
          'Tick “I’ve saved it” in the app.',
        ] },
        { type: 'dont', items: [
          'Don’t take a photo or screenshot of them.',
          'Don’t type them into a text, email, or any website.',
          'Don’t tell anyone the words — not even someone claiming to be from the church or support.',
        ] },
        { type: 'rule', text: 'The 12 words live on paper, not on a screen — and only you have them.' },
        { type: 'tech', text: 'The 12 words are a standard BIP-39 mnemonic. They deterministically derive your private key (NIP-06), so the same words rebuild the exact same identity on any device or compatible app — there’s nothing on a server to “recover”.' },
      ],
    },
    {
      id: 'faq',
      illo: 'qr',
      title: 'Questions people actually ask',
      summary: 'The handful of things that catch people out — answered plainly, including the ones with an awkward answer.',
      minutes: 4,
      star: true,
      blocks: [
        // 2026-08-07, owner: the NIV answer moved here off the marketing page, and the rest were gathered from
        // the places people genuinely get stuck. Every answer below is checked against what the code actually
        // does — the value of a FAQ is that it is the one place allowed to give the awkward answer.
        { type: 'p', text: 'If something here does not match what you are seeing, ask a steward — do not assume you have broken it.' },

        { type: 'list', items: [
          { lead: 'Why isn’t the NIV (or ESV, or NLT) here?', text: 'Because they are not free to give away. Those translations are owned by publishers who charge for the right to include them in an app, per person, every year — and we would have to pass that on to your church. TrinityOne is free and stays free, so it ships the translations that are free to share: the WEB, the KJV, the ASV and over a thousand more, in many languages. If your church reads the NIV on a Sunday, bring your own Bible and use TrinityOne for everything around it. We would rather say this plainly than quietly charge you for it.' },

          { lead: 'I’ve got the app, but I can’t find my church.', text: 'There is no public list of churches to search — that is deliberate, because a searchable directory of congregations is exactly the thing some churches cannot afford to have. You join with the link, QR code or joining code your church shares. If you do not have one, ask whoever invited you, or anyone already using it at your church.' },

          { lead: 'It says “waiting for approval”. How long?', text: 'A steward usually lets people in within a day. You will see it the moment it happens if the app is open — and if you closed it, you are told when you next open it. Nothing is lost either way. Your phone will not buzz, so there is nothing to wait up for.' },

          { lead: 'Can my church leaders read my private messages?', text: 'No — one-to-one messages are encrypted, so the server holds only scrambled text. But it does see THAT you and another person messaged, and when. Church group rooms are different: unless your church turned on encryption for a room, the server can read what is written there. The app says so at the top of every room, and it is worth believing it.' },

          { lead: 'I lost my 12 words and my phone. Can a steward fix it?', text: 'Partly, and it is important to know which part. A steward can put you back in your place — your name, your church, your groups — by moving your seat onto a new account. What cannot come back is anything that was locked to the old account: your old private messages, and any care records sealed to you. Those went with the words. This is the reason we make a fuss about writing them down.' },

          { lead: 'Why can’t I message this person?', text: 'If either of you is a young person, the church decides who may message whom: a child can message their own parent and the approved people at the church — the adults it has cleared for youth work, and whoever looks after safeguarding — and nobody else, including another child. It works both ways, so an adult who is not cleared cannot start a conversation with a child either. It is enforced by the server, not just hidden in the app, so it holds even on a modified phone.' },

          { lead: 'Do I need to be online?', text: 'Not for the Bible — it is on your phone and works with no signal at all, including on a plane or in a basement. Anything involving other people (messages, rotas, care) needs a connection, and anything you write while offline is kept and sent when you are back.' },

          { lead: 'What is a “relay”, and do I need one?', text: 'The small server that carries your church’s messages. As a member you never touch it — your church is on one already. Churches can run their own if they want everything on hardware they control, and that is the only reason the word appears anywhere.' },

          { lead: 'Someone sent me the app as a file. Should I install it?', text: 'No — not even from someone you trust. Download it yourself from the TrinityOne site or your own church’s address. A changed copy looks exactly the same as a real one, and your phone cannot tell the difference the first time you install it. The person who sent it to you may not know theirs was tampered with.' },

          { lead: 'Can our church put its events on our own website?', text: 'Yes. A steward turns it on in the console under Settings → Church → Your website — it’s off until someone does. It publishes a feed of the events you choose (the whole church’s, or a group’s if a steward ticks them in) as a link you paste into your website’s calendar, or subscribe to from a calendar app like Google or Apple Calendar. There’s also a small widget script for a church whose website can run one. Either way, only the events you’ve chosen to share ever leave the app — nobody’s name, message or private group ever appears on it.' },
        ] },

        { type: 'callout', tone: 'sage', text: 'Nothing here is a trick question. If an answer above worries you, that is a good reason to talk to your church rather than to stop using it — most of these have a simple next step.' },
      ],
    },
    {
      id: 'name',
      illo: 'face',
      title: 'Setting up your name & picture',
      summary: 'Be recognised in chat without giving any personal details.',
      minutes: 2,
      blocks: [
        { type: 'list', items: [
          { lead: 'Name', text: 'Tap You at the bottom, choose Add your name — or Edit name & mark if you have already set one — and type a friendly name — e.g. “Maria from Tuesday group”. Leave it blank to keep it private.' },
          { lead: 'Picture', text: 'Pick a symbol or your initial on a colour you choose. If your church turns on member photos, adults can also set a real photo — children always keep a symbol or initial, for safety. A steward can reset a photo that isn’t suitable.' },
        ] },
        { type: 'note', text: 'You can change these any time. They’re the only things others see — never your phone number, email, or real name.' },
        { type: 'callout', tone: 'sage', text: 'Some churches ask everyone to use a real first and last name so people recognise each other. If yours does, you’ll see a gentle nudge to add your surname — it stays within your church and shares no other details.' },
      ],
    },
    {
      id: 'reading',
      illo: 'book',
      title: 'Reading the Bible',
      summary: 'A whole Bible in your pocket — and it works with no signal.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'The Study Bible is a complete Bible you can read anywhere — on the bus, in the garden, in church — even with no internet at all. The first time you open it, a clear modern translation (the Berean Standard Bible) sets itself up for you. Nothing to buy, nothing to sign up for.' },
        { type: 'list', items: [
          { lead: 'Turn to any passage.', text: 'Tap the book name at the top to jump to a book and chapter.' },
          { lead: 'Make it comfy.', text: 'In the reader’s settings you can make the words bigger, and switch on tappable Strong’s word helps.' },
          { lead: 'Keep what speaks to you.', text: 'Highlight a verse, add a note, or bookmark it — these stay private and sync across your devices.' },
        ] },
        { type: 'steps', label: 'Add another translation', items: [
          'In Read, tap the translation name at the very top (e.g. “BSB”).',
          'Tap “Browse all translations” and search — there are over a thousand, in many languages.',
          'Tap one to download it. It saves to your phone, then works offline forever after.',
        ] },
        { type: 'note', text: 'Bibles download only when you choose one, to keep the app small. Once downloaded, they’re yours offline. To switch versions, just tap the name at the top and pick.' },
        { type: 'callout', tone: 'sage', text: 'Want to find a verse? Use Search to look across every translation you’ve installed — by word or by reference.' },
        { type: 'tech', text: 'Translations are stored locally (IndexedDB) and read with a bundled WebAssembly SQLite engine, so the reader is fully offline once downloaded. Modules use open formats (MySword .bbl.mybible and USFM / Open.Bible); the 1,000+ extra translations are available from eBible.org.' },
      ],
    },
    {
      id: 'plans',
      illo: 'book',
      title: 'Reading plans & devotionals',
      summary: 'Read through the Bible with a rhythm, and catch what your church shares.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'The Plans tab helps you read with a rhythm — and it’s where the devotionals and reading plans your church shares turn up.' },
        { type: 'list', items: [
          { lead: 'Follow a plan', text: 'Browse and tap a plan to start. Each day shows your next reading; tick it off as you go. Your progress is saved and syncs across your devices.' },
          { lead: 'Devotionals from your church', text: 'When your church shares a devotional or a plan, it appears here — sometimes a few at once, sometimes one a day as they’re released.' },
          { lead: 'Keep your streak', text: 'Open the app each day to build a quiet reading streak — a gentle nudge, never a guilt-trip.' },
        ] },
        { type: 'note', text: 'Nothing here needs a sign-up — what you follow and your progress sync across your devices.' },
      ],
    },
    {
      id: 'library',
      illo: 'book',
      title: 'The Library — extras, study tools & audio',
      summary: 'More translations, study helps, and the Bible read aloud.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'The Library is where you add to your shelf — more Bible translations, study tools, and audio Bibles you can listen to. Everything downloads only when you choose it, so the app stays small and works offline once it’s on your phone.' },
        { type: 'list', items: [
          { lead: 'Audio Bibles', text: 'Download a book and listen — handy for the commute, the kitchen, or resting your eyes. A little player keeps your place.' },
          { lead: 'Study tools', text: 'Add dictionaries and word helps (like Strong’s) to dig into the original words.' },
          { lead: 'Listen & Watch', text: 'If your church links a podcast or a video channel, their talks show up under Listen and Watch.' },
        ] },
        { type: 'callout', tone: 'sage', text: 'Downloads live on your phone and don’t need a signal once they’re there. Remove anything you’re not using to free up space — you can always get it again.' },
      ],
    },
    {
      id: 'community',
      illo: 'people',
      title: 'Your church & messaging',
      summary: 'Stay connected with your church family — simply and safely.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'The Community tab is where your church life lives: announcements, group chats, and private messages. It’s a quiet, friendly space — just your church, no strangers, no adverts.' },
        { type: 'steps', label: 'Follow your church', items: [
          'Tap You at the bottom → “Your churches” → “Follow another church”.',
          'Point your camera at the church’s QR code, or paste the link they gave you.',
          'That’s it — you’ll see their groups and announcements.',
        ] },
        { type: 'note', text: 'Some churches approve new members first. If yours does, you’ll see “Request sent — waiting for approval” — you can look around, and you’ll be able to post once a steward lets you in.' },
        { type: 'list', items: [
          { lead: 'Groups & announcements', text: 'Join in the chat, or read what the church shares. A little dot on Community tells you when something new arrives.' },
          { lead: 'Private messages', text: 'Message anyone in your church one-to-one. These are private — only you and they can read them. To keep young people safe, a child’s private messages are limited to their own parent and the approved people at the church — the adults it has cleared for youth work, and whoever looks after safeguarding. Two children cannot message each other privately.' },
          { lead: 'Share what blesses you', text: 'Send a verse, a note, or a prayer into a group with a tap.' },
          { lead: 'Prayer requests', text: 'Mark any message as a prayer request (tap 🙏) — others can see it and lift it in prayer.' },
          { lead: 'Polls', text: 'A quick poll might pop up in a group (“which date for the picnic?”). Tap an option to vote and watch the results update.' },
        ] },
        { type: 'callout', tone: 'gold', text: 'It’s a church, so do use your name — it helps people recognise and welcome you. You can stay private if you’d rather (see “Setting up your name & picture”).' },
        { type: 'p', text: 'A gentle word about that “key” you may have read about:' },
        { type: 'list', items: [
          { lead: 'You don’t manage it day to day.', text: 'The key is just how the app quietly proves it’s really you posting — there’s no password to type and nothing to log into. You simply use the app.' },
          // HONESTY (audit 2026-07-24): this used to say the church "can't see your private things" full stop.
          // The CONTENT of a message is genuinely sealed, but a direct message carries an unencrypted "to" tag,
          // so the relay — which for a self-hosting church IS the church — can see WHO messaged whom and when.
          // For a congregation where the social graph is the danger, someone could act on the old sentence in a
          // way that gets them hurt. Say exactly what is and isn't hidden, and where to ask.
          { lead: 'What you write stays between you.', text: 'Your notes are encrypted — only you can read them, even on the relay. What’s inside a direct message can only be read by you and the person you’re writing to — not your church, not us. The server that carries it can still see that you messaged someone, and when. If that matters where you live, ask your leaders how your church’s server is run.' },
          // WHERE THE ROOM DISCLOSURE LIVES NOW. Until 2026-08-13 every church room carried the sentence
          // "Church room · not end-to-end encrypted, so the relay can read messages here" across the top,
          // every time it was opened. The owner removed it: a permanent warning on a screen you open twenty
          // times a day is not read, and it made the room feel like somewhere to be careful rather than
          // somewhere to talk. The room still says "Not encrypted" on its face — but the fact needs somewhere
          // it is EXPLAINED, and the entry above says direct messages are private without saying that rooms
          // are not, which on its own reads as though everything is. So it is answered here, where a member
          // who wonders can find it.
          { lead: 'A church room is not the same as a message to one person.', text: 'When a room says “Not encrypted”, it means the server that carries your church’s messages can read what is written there. It is private from the outside world and from other churches, but not from whoever runs that server. Direct messages, and any room marked “End-to-end encrypted”, are different — those the server only ever holds scrambled. A good rule: treat a church room like talking in the hall after a service.' },
          { lead: 'The one thing to keep safe is your 12 words.', text: 'They’re the backup for everything — your name and your groups. Write them on paper once and you’re covered, even on a new phone.' },
        ] },
        { type: 'callout', tone: 'sage', text: 'Not sure about the 12 words? It really is just one small thing to do once — the guide “Your 12 words” walks you through it gently, and any steward at church will happily help.' },
        { type: 'tech', text: 'Chat runs on Nostr, an open protocol: posts are signed events a relay stores and serves — you can point the app at any relay, including your church’s own. Direct messages are end-to-end encrypted (NIP-44), so the relay holds only the ciphertext of what you wrote — it does still hold WHO messaged whom and WHEN, which is not yet hidden (sealing that, NIP-17, is on the roadmap). Group membership, invite-only privacy and the safeguarding rules are enforced by the relay’s write-policy server-side, so a modified app can’t bypass them.' },
      ],
    },
    {
      id: 'serving',
      illo: 'bell',
      title: 'Serving & church events',
      summary: 'See when you’re on the rota, say if you can make events, and find the order of service.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'If you help serve at church — welcome team, worship, kids’ work — the Study Bible keeps it simple. The Serving area shows where you’re needed and lets you reply in a tap.' },
        { type: 'list', items: [
          { lead: '“You’re serving” card', text: 'When you’re on the rota, a card shows your next slot — the team, your role, the date and time. Add it to your calendar with one tap.' },
          { lead: '“Can you serve?” requests', text: 'If your church asks you to cover a slot, you’ll get a gentle request — tap Yes, Can’t this time, or ask a teammate to swap.' },
          { lead: 'Swap or step back', text: 'On a slot you’re already on, tap to ask a specific teammate to swap, or “I’m away — take me off”. Your leader is told gently, so nothing is left uncovered.' },
          { lead: 'Mark when you’re away', text: 'Going on holiday or away for a few Sundays? Mark those dates away and you won’t be put on the rota for them — no need to decline each one.' },
          { lead: 'Order of service', text: 'If there’s a run sheet for the service, an “Order of service” button on your serving card shows what’s happening, in order, and who’s leading each part (with song details for worship teams).' },
        ] },
        { type: 'p', text: 'And for everything that’s on:' },
        { type: 'list', items: [
          { lead: 'Events & socials', text: 'See what’s coming up — workdays, prayer evenings, socials. Tap an event for full details.' },
          { lead: 'Let them know you’re coming', text: 'Tap Going / Maybe / Can’t so your church can plan.' },
        ] },
        { type: 'note', text: 'You only ever see serving and events for the church you follow — nothing from anywhere else.' },
      ],
    },
    {
      id: 'care',
      illo: 'heart',
      title: 'Practical care, asking for help & meal trains',
      summary: 'When someone needs a hand, the church can rally round — and you can ask, privately, without waiting to be noticed.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'When a family has a new baby, someone’s unwell, or a person is grieving, the church can gather round with real, practical help. If your church turns this on, you’ll see open “needs” you can sign up for — a cooked meal on Tuesday, a lift to an appointment, a bit of shopping, a friendly visit. It’s the kind of showing-up a phone message can’t do on its own.' },
        { type: 'list', items: [
          { lead: 'See what’s needed', text: 'Open needs appear in your Today screen and under the Care tab — each shows the type of help, who it’s for, and which days still need someone.' },
          { lead: 'Pick a day to help', text: 'Tap a day and tap “I’ll help”. It shows as covered so two people don’t turn up for the same slot. Changed your plans? Tap again to step back — no fuss.' },
          { lead: 'Say what you’re bringing', text: 'For meals, you can jot a quick note (“lasagne + salad”) so the family gets some variety and helpers don’t all bring the same thing.' },
        ] },
        { type: 'callout', tone: 'sage', text: 'If the help is for you, the need is yours to steer. You’ll see “This is for you”, and on any day you’re already sorted you can tap “I’m covered” — that day comes off the list, so no one cooks a meal you don’t need. (“I’m sorted — close this” is different: it closes the whole thing, and your church stops signing up to help.)' },
        { type: 'p', text: 'You don’t have to wait for someone to notice. If Care is on for your church, a private “Ask for help” sits on your Today screen too — for the week you can’t say out loud what’s going on, or don’t want the whole church to know.' },
        { type: 'list', items: [
          { lead: 'Tap “Ask for help” and say what’s going on', text: 'This is never posted as an open need. It goes straight to your church’s care team as a private, sealed message — only they see it, never the whole church.' },
          { lead: 'It opens a private chat with the care team', text: 'So you can say more, answer a question, or arrange a time — just between you and them.' },
          { lead: 'Change your mind, withdraw it', text: 'Withdrawing deletes your request and that chat together. Nothing is kept once you take it back.' },
        ] },
        { type: 'note', text: 'A young person asking for help is only ever seen by the adults your church has cleared for youth work — the app doesn’t call them “the care team” on a child’s screen, but they’re the same trusted people.' },
        { type: 'callout', tone: 'gold', text: 'Sometimes your church will run a “safety check” — a gentle roll-call after something happens, asking everyone to say they’re OK. If you see one, tap “I’m safe”, or “I need help” if you’re not — either way, your church knows.' },
        { type: 'note', text: 'Some churches keep the whole Care area to a small care team rather than the whole church — that changes who sees an open “need”, never who sees a private “Ask for help”, which always goes to the care team (or cleared adults, for a child) alone. Either way, it’s only ever your own church, and only for as long as the help is needed.' },
      ],
    },
    {
      // THE ARTICLE THE KIDS TAB'S HELP BUTTON OPENS. The owner's instruction of 2026-09-10 — "cut down on the
      // instructional copy in the ui itself. Use tool tips and help docs for this kind of information" — means
      // the screen carries one short true sentence per state and everything else lives here.
      //
      // ⚠ THE ID IS LOAD-BEARING. app/screens-serving.jsx calls ctx.openHelp('checkin-register'), and
      // HelpArticleView does `if (!a) return null` on an id it cannot find — so a typo here gives a worker a
      // header, a back button and a blank page. That is live today for ctx.openHelp('wallet') in
      // screens-giving.jsx, which names an article that does not exist.
      id: 'checkin-register',
      illo: 'shield',
      title: 'The children’s register',
      summary: 'If your church has cleared you for children’s check-in, this is what you can see — and what it means when you can’t.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'Some churches check children in and out of their groups on a Sunday. If your church has cleared you to help with that, a Kids tab appears under Serving, showing who is in the room and each child’s pickup code. Nobody else in the church sees this tab at all.' },
        { type: 'list', items: [
          { lead: 'Your church clears you once, not every week.', text: 'A steward marks you as cleared for children’s check-in — usually for a year, the way a church already does it. That is a separate decision from being cleared to message young people, and doing one does not do the other.' },
          { lead: 'A key arrives for each session.', text: 'Being cleared is not the same as holding a key. Your church’s console hands out a key for each session, and only for the session it is for — so last Sunday’s key opens last Sunday and nothing else.' },
          { lead: 'Tap to see a pickup code.', text: 'Codes stay covered until you ask for one, and only one shows at a time. A register with every code painted down the screen is a phone anyone can read over your shoulder.' },
        ] },
        { type: 'p', text: 'The screen tells you exactly which of four things is true, because they look the same if nobody says:' },
        { type: 'list', items: [
          { lead: '“No session keys have reached this phone.”', text: 'Nothing is wrong and nothing is broken. Your church has cleared you and has not yet handed out a key — which it does from its console, so a church whose console has not been opened has no keys to hand out yet. Ask whoever runs the console.' },
          { lead: '“Nobody has been checked in yet.”', text: 'You hold the key, the register is open, and no child has arrived. This is the ordinary start of a morning.' },
          { lead: '“This phone cannot open N records.”', text: 'Children are checked in and this phone has no copy it can read — usually because the console had no key for that session when it wrote them. The register is not empty; ask at the desk.' },
          { lead: '“N records belong to another session.”', text: 'Records reached this phone from a session you hold no key for. They are counted and never opened. Your key opens your session, and deliberately nothing else.' },
        ] },
        { type: 'rule', text: 'Nothing here ever stops a child being checked in. If your clearance has run out mid-morning the register stays on your screen and the desk keeps working — the app tells you, it does not lock you out.' },
        { type: 'note', text: 'You are shown a child’s name and pickup code because that is what the door needs. You are not shown medical, allergy or contact details — those are not in this part of the app.' },
        { type: 'tech', text: 'Each check-in record is locked twice over. One copy is sealed to your church’s safeguarding key, so the safeguarding lead can always read the register; a second copy rides on the same record, sealed under that one session’s key, which is what your phone opens. The session key lives only inside a church-signed envelope, wrapped separately to each person cleared for that session, so your phone can unwrap its own share and nobody else’s. Your church’s relay serves you a record only while both hold — you are named in that session’s envelope AND your clearance is live — so the screen is reading what the relay decided, never deciding it.' },
      ],
    },
    {
      id: 'directory',
      illo: 'people',
      title: 'The church directory',
      summary: 'Find someone in your church and reach them — without sharing phone numbers.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'The directory is your church’s private “People” list. It’s how you find a face and a name when you want to reach someone — without anyone handing out phone numbers or email addresses.' },
        { type: 'list', items: [
          { lead: 'Find a person', text: 'In Community, open People and search by name. Tap someone to start a private, one-to-one message.' },
          { lead: 'It’s only your church', text: 'The directory shows the people in your church and no one else — no strangers, no wider internet.' },
          { lead: 'You choose what shows', text: 'Others see the name and picture you set (see “Setting up your name & picture”) — never a phone number, email, or real name you haven’t chosen to share.' },
        ] },
        { type: 'note', text: 'To keep young people safe, the same protections apply here: a child can only be messaged by their own parent and the church’s approved people (see “Children & keeping young people safe”).' },
      ],
    },
    {
      id: 'family-safety',
      illo: 'people',
      title: 'Children & keeping young people safe',
      summary: 'How your church protects under-18s — and how a parent sets up a child’s account.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'TrinityOne helps your church look after children online. Your church — not a tick-box — decides who is a child and which adults are cleared to work with young people, so the protection matches the care already taken in person. It works alongside your church’s safeguarding (background checks, policy), never instead of it.' },
        { type: 'list', items: [
          { lead: 'Children see only child-safe groups', text: 'A young person’s app shows just the groups your church has marked safe for them. Adult spaces never appear.' },
          { lead: 'Private messages are protected', text: 'A child can only be privately messaged by their own parent and by approved people at the church — the adults it has cleared for youth work, and whoever looks after safeguarding. Nobody else can, and neither can another child.' },
          { lead: 'Your leaders are always reachable', text: 'A young person can always message the church itself if they need help.' },
        ] },
        { type: 'p', text: 'None of this is hidden from your child, either — it’s explained to them, in their own app, so a protection doesn’t just feel like the app being broken.' },
        { type: 'list', items: [
          { lead: 'Their own profile says what kind of account it is', text: 'A young person’s profile tells them plainly: your church has set this up as a young person’s account, private messages are limited to the checked adults and to your parent or guardian, and everything else works normally. Only they and your church’s stewards see this.' },
          { lead: 'A locked “Restricted” tag explains itself — differently to each side', text: 'When a message is blocked, tapping “Restricted” explains why. A young person is told what they can still do — read, join their groups, message a checked adult or leader. An adult on the other end is only ever told that messages here are limited for safeguarding — they are never told the other person is a child.' },
          { lead: 'A blocked message says so honestly', text: '“Not delivered”, straight away. It never pretends to send and quietly go nowhere.' },
        ] },
        { type: 'p', text: 'A parent can set up and look after a child’s account from their own phone:' },
        { type: 'steps', label: 'Set up your child’s account', items: [
          'Tap You at the bottom → “Children’s accounts” → “Add a child”.',
          'Enter their name. The app makes a new account and shows you its 12 recovery words — write them down and keep them safe.',
          'On your child’s phone, sign them in with the code you are shown: in the app, “Someone set this up for me”, then point their camera at it. If the app is not installed yet, their phone’s normal camera opens it in the browser instead.',
          'A steward confirms the link — then your child is protected by the rules above.',
        ] },
        { type: 'callout', tone: 'sage', text: 'You hold your child’s 12 recovery words, so the account is yours to look after. A steward confirms every parent–child link, so no one can attach themselves to a child who isn’t theirs.' },
        { type: 'note', text: 'Not every child needs a parent account. A young person who comes to youth club can join on their own and your church will still mark and protect them — the parent link just adds a guarantee that you and your child can always reach each other.' },
        // MARKETING-AUDIT-2026-08-05: from verify-a-child.html, now deleted. That page had been serving three
        // unresolved "📸 Screenshot placeholder — replace this box with a real screenshot" boxes to the public
        // since 2026-06-25; the steps are the part that mattered and they read fine without pictures.
        { type: 'p', text: 'For stewards — how you mark a young person. A child is only ever marked by a steward, or confirmed from a parent’s request. It is never self-declared, and never a “are you over 18?” tick-box:' },
        { type: 'p', text: 'A young person is never a guardian. If you mark someone as a child who is already listed as another child’s parent or pickup contact, that role ends there and then — the console tells you which children they have been unlinked from. It is the same rule read from both ends: a child cannot be confirmed as a guardian, and marking someone as a child undoes it if it already happened.' },
        { type: 'steps', label: 'Mark a young person as a child', items: [
          'Open the Steward console → Members, and find them in the list.',
          'Tap “Child”. A badge appears beside their name — that is the whole job.',
          'The two protections above start immediately, and are enforced by the relay rather than by their phone, so they cannot be switched off by tampering with a device.',
        ] },
        { type: 'note', text: 'This supports your church’s safeguarding — it doesn’t replace background checks, training, supervision or policy. If you’re ever concerned, speak to your church’s safeguarding lead.' },
        { type: 'tech', text: 'This is enforced at the relay, not just hidden in the app: the minor and approved-adult lists are owner-only, and the write-policy blocks child↔adult direct messages and child posts to adult groups server-side, so a tampered or third-party client can’t get around it.' },
      ],
    },
    {
      id: 'notifications',
      illo: 'bell',
      title: 'Notifications — staying in the loop',
      summary: 'Get a gentle nudge when something needs you — and choose exactly what.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'The Study Bible can let you know when there’s something for you — a direct message, a church announcement, or a request to serve. You’re always in control of what comes through. One thing to know on the Android app: serving reminders arrive once you’ve closed the app. Direct-message, announcement and serving-request alerts arrive while the app is open. If you turn on “Alerts while closed” in these settings, this phone also checks for new messages every so often while the app is closed and tells you there are some — never who from or what they say; this works only if you have no PIN, or you’ve chosen “Stay open” so the phone can read them. Those alerts also put a bare “N new messages” count on the home-screen widget, which goes away when you lock, forget this device, or switch it off. Add the Study Bible to the Home Screen on an iPhone, or use it in a browser tab, and all four work even with the app closed.' },
        { type: 'steps', label: 'Turn them on or off', items: [
          'Tap You at the bottom → Notifications.',
          'Turn “Allow notifications” on (your phone may ask permission — tap Allow).',
          'Switch on only the things you’d like to hear about.',
        ] },
        { type: 'list', items: [
          { lead: 'Direct messages', text: 'When someone messages you directly. The alert never shows the message itself — just that one arrived.' },
          { lead: 'Church announcements', text: 'When your church posts in its announcements channel. This also covers two other things your church may turn on — a featured sermon, and a “please confirm you’re safe” safety check — there’s no separate switch for either yet, so turning announcements off turns those off too.' },
          { lead: 'Serving requests', text: 'When your church asks if you can serve.' },
          { lead: 'Serving reminders', text: 'A gentle reminder the evening before you’re due to serve.' },
        ] },
        { type: 'callout', tone: 'sage', text: 'On an iPhone or iPad, alerts work once the Study Bible is added to your Home Screen: tap the Share button → “Add to Home Screen”, then open it from the new icon and turn notifications on. The Notifications screen shows these steps for your device.' },
        { type: 'note', text: 'Changed your mind? Come back any time and switch things off. If your phone has blocked notifications, the app will show you a short note on how to turn them back on.' },
      ],
    },
    {
      id: 'restore',
      illo: 'phone',
      title: 'Getting a new phone',
      summary: 'This is exactly why you wrote down your 12 words.',
      minutes: 2,
      blocks: [
        { type: 'callout', tone: 'clay', text: 'Back up before you need to. The right day to save your 12 words is today — not the day your phone is lost, stolen, or broken. Open the Help screen and tap “Back up my 12 words”, write them on paper, and keep it somewhere safe. Those words are the one and only thing that brings your account — your name, your church and your groups — back.' },
        // CORRECTED TWICE. It first described a 12-word screen that did not exist; it was then rewritten to say
        // the backup FILE is the only way back — and that became wrong on 2026-07-26, when the member app got
        // the three routes below. Copy that denies a capability is as costly as copy that invents one: it sends
        // a member who has their words to "start fresh" as a stranger to their own church.
        { type: 'steps', label: 'Use on another phone', items: [
          'Install the Study Bible on the new phone and open it.',
          'Choose “I’ve used it before”.',
          'Still have the old phone? Pick “I still have my old phone” and hold the two together — nothing to type. Otherwise type your 12 words.',
          'Compare the check code on both phones before you finish — all eight characters must match.',
          'You’re back — same account, same church, same groups.',
        ] },
        { type: 'note', text: 'Your notes, bookmarks, highlights, journal and prayer sync automatically — they’ll appear on your new phone once it connects to your church. One more thing the words don’t bring back: which churches you followed. Nothing is lost, but you’ll need to follow each one again with its link or QR code — it takes a moment.' },
        { type: 'callout', tone: 'sage', text: 'Lost the words AND the old phone? Ask a steward. Choose “I’ve lost my 12 words”, show them the code on your screen, and your church can put you back in your place. Your old private messages stay locked — nobody can open those, which is the point of them being private.' },
        { type: 'tech', text: 'The backup file holds your BIP-39 identity plus your local study data, encrypted with your passphrase (AES-GCM, key stretched with memory-hard Argon2id; older files still open with the PBKDF2 they were made with). Restoring re-derives the same key, so you are the same person to your church. Note that your followed churches are stored on this device, so re-following is a manual step today.' },
      ],
    },
    {
      id: 'how-it-works',
      illo: 'qr',
      title: 'How it works (the technical bit)',
      summary: 'For the curious and the technical — the open standards under the warmth.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'You never need any of this to use TrinityOne. But if you like to know how a thing really works, here it is — and it’s all open standards, nothing proprietary.' },
        { type: 'list', items: [
          { lead: 'Your identity', text: 'A secp256k1 keypair on your device (the curve Nostr and Bitcoin use). Your public key is who you are; your private key signs what you post. No server-side account exists.' },
          { lead: 'The 12 words', text: 'A BIP-39 mnemonic that derives your key (NIP-06). The same words rebuild the exact same identity anywhere — nothing is stored on a server to “recover”.' },
          { lead: 'Messaging', text: 'Nostr, an open protocol. Posts are signed events held on relays (your church can run its own). Direct messages are end-to-end encrypted (NIP-44) — relays see only the ciphertext of the message, but still see who messaged whom and when.' },
          { lead: 'Privacy & safeguarding', text: 'Enforced by the relay’s write-policy, not just the app: membership, invite-only groups and child↔adult message rules are checked server-side, so a modified client can’t bypass them.' },
          { lead: 'The Bible', text: 'Stored locally (IndexedDB) and read with WebAssembly SQLite — fully offline. Modules are open formats (MySword, USFM / Open.Bible).' },
          { lead: 'Open source', text: 'The whole app is AGPL-3.0 and self-hostable — a church can run its own relay on a small box and hold all of its own data.' },
          // MARKETING-AUDIT-2026-08-05. Salvaged from how-trinityone-stays-up.html, which has been moved out
          // of the public site (it published the live relay hosts, their tailnet names, and the fact that the
          // primary and the fallback are the same machine). Its glossary was the genuinely good part and the
          // only part a reader outside the project needed — these are the three terms the rest of the site
          // uses without ever defining.
          { lead: 'Relay', text: 'The small server that stores and passes on your church’s messages. It holds events, not accounts — it is plumbing, and your church can run its own or use ours.' },
          { lead: 'Nostr', text: '“Notes and Other Stuff Transmitted by Relays” — the open protocol underneath. Every message is a small JSON document signed by your key, which is why no company has to be trusted to carry it.' },
          { lead: 'Module', text: 'A downloadable file — a Bible translation, a dictionary, a commentary, a devotional. It is cached on your device the first time you download it, and works offline after that.' },
        ] },
        { type: 'tech', text: 'Deeper still: the code is plain, bundler-free JSX you can read end to end, and the architecture and specs live in the project’s README and reference docs. Found a security issue? There’s a responsible-disclosure policy in SECURITY.md.' },
      ],
    },
    {
      id: 'scams',
      illo: 'noask',
      title: 'Staying safe from scams',
      summary: 'Because you’re in charge of your own key, a few simple rules keep you safe.',
      minutes: 2,
      blocks: [
        { type: 'list', items: [
          { lead: 'No one will ever need your 12 words.', text: 'The church won’t ask. We won’t ask. Support won’t ask. Anyone who asks is trying to take your account — and any money in it.' },
          { lead: 'We’ll never ask you to “verify” your words.', text: 'Any message asking you to confirm your words or key is not from us.' },
          { lead: 'If something feels off, pause.', text: 'Ask a trusted person at church before doing anything.' },
        ] },
        { type: 'rule', text: 'If in doubt: don’t share, don’t type them in. Close the app and ask someone you trust.' },
      ],
    },
    {
      id: 'console',
      illo: 'safe',
      title: 'For leaders — the steward console',
      summary: 'Run your church from a computer: members, groups, rotas, events and invites.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'If you lead or help run a church, the steward console is your behind-the-scenes desk — best opened on a computer. It’s where you welcome members, set up groups, build the serving rota, and post announcements. A first-time setup wizard walks you through naming the church and creating a few starter groups in about a minute.' },
        { type: 'list', items: [
          { lead: 'Invite people in', text: 'Share a joining code — a QR or a short code — for members to scan or type. If you prefer, approve each new member before they can post.' },
          { lead: 'Members', text: 'See who’s joined, and mark who’s a child and which adults are cleared for youth work, so the safeguarding rules apply automatically (see the guide on keeping young people safe).' },
          { lead: 'Groups & announcements', text: 'Create chat rooms and announcement channels, set which are open or invite-only, and mark the ones that are safe for children.' },
          { lead: 'Rota', text: 'Build serving teams and schedules, send “Can you serve?” requests, and see who’s said yes, can’t, or is away.' },
          { lead: 'Events & calendar', text: 'Post events and socials and see who’s coming.' },
          { lead: 'Where your church lives (the relay)', text: 'Every church runs on a relay — the small server that carries its chat, members and announcements (the Bible reader needs none of it). New churches start on the shared TrinityOne relay with nothing to set up; when you’re ready, Settings → Infrastructure → Relays can point your church at one you trust, or your own, without anyone losing anything.' },
          { lead: 'Your website', text: 'Settings → Church → Your website can share your calendar with the outside world — off until you switch it on. Turn it on and your church’s events publish to a link you can paste into your own website’s calendar, or subscribe to from a calendar app; a group’s events only join it if a steward ticks them in one by one. You choose how far ahead it looks, what the calendar is called, and whether each event shows full details or just the title and time. Only the events you choose to share ever leave the app — nothing about your members does. One honest note: the feed’s own web address shows which relay serves your church, the same way any website address names the server it lives on.' },
        ] },
        { type: 'callout', tone: 'sage', text: 'Practical care — meal trains, lifts and errands — switches on under Settings → Congregation → Features when your church wants it. Church finances, a treasurer’s ledger, is already there in the console’s own list (see the next guide).' },
        { type: 'note', text: 'Being a helper is delegated and revocable: a helper gets their own key and can be added or removed at any time, so leadership can change hands without anyone losing access to the church.' },
        // MARKETING-AUDIT-2026-08-05: from stewards-guide.html, now deleted (940 words, zero inbound links —
        // it had no href pointing at it from anywhere on the site). This distinction is the useful part, and
        // it is genuinely load-bearing: one of the two options cannot be undone.
        { type: 'p', text: 'There are two ways to share control of a church, and the difference is mostly about whether you can undo it:' },
        { type: 'list', items: [
          { lead: 'A helper (recommended)', text: 'Nothing secret changes hands — you send an invite, they request, you approve, and they act under their own key. The church key is never copied to their device. Revoke them and they lose access instantly. Use this for volunteers and for a second leader you might change.' },
          { lead: 'A full handoff', text: 'You give someone the church’s 12-word recovery phrase, making them a co-owner with exactly your powers. This cannot be undone — once they have the phrase they have it for good, and the only way back is to move the church to a new key. Share it only with someone you would trust to be the church permanently.' },
        ] },
        // D4. stewards-guide.html listed "Manage who joins (approve / admit)" for a delegate with no caveat.
        // A delegate genuinely can admit — but the blocklist is owner-only at the relay
        // (scripts/gateway.mjs: `if (d.startsWith(BLOCKED_D)) return isLeader;  // OWNER-ONLY: banning is not
        // delegated to stewards`), so the half of "managing who joins" that keeps somebody OUT is not
        // delegated. A church that hands moderation to a volunteer needs to know that before it matters.
        { type: 'note', text: 'One limit worth knowing: a helper can let people in, but only the owner can block or remove someone. If you are handing over the welcoming, keep the owner reachable for the times it has to go the other way.' },
        { type: 'tech', text: 'The console is the same app pointed at the church’s relay with owner/steward privileges. The relay’s write-policy is the real gatekeeper — membership, approvals, invite-only groups and the safeguarding rules are all enforced server-side, so they hold even against a modified client.' },
      ],
    },
    // THE ONE-LINE INSTALLER'S HOME (2026-09-21). relay-app/install.sh appeared in no help doc; the only place a
    // steward met it was the console's relay card, as a raw `curl … | sudo bash` with no explanation. Owner's
    // findings from a fresh Ubuntu box (reference/BACKLOG.md, 2026-09-19): the .deb double-click that works on
    // 22.04 does nothing on 24.04, and the AppImage has to be marked executable first. The card now links here.
    // The install script is the trust root (it pins the release key it checks every download against), which
    // is WHY the form is download → read → run, and never `curl | sudo bash`.
    //
    // EVERY ADDRESS HERE SERVES THE FILE IT NAMES (the same day's audit, §6): the first draft sent the server
    // to app.trinityone.church for install.sh and, through it, for bundle.tgz — and that host serves neither
    // (no release key, no source checkout). The installer, the bundle and its signature are now assets of the
    // GitHub Release for each relay-v* tag (scripts/publish-relay-bundle.sh), and
    // scripts/the-one-line-installer-has-a-home.test.mjs pins every download address printed here to an asset
    // that script uploads. The key's fingerprint is printed so a reader has something to compare the script
    // against that did not arrive with it; the same test pins it to relay-app/release-pubkey.pem.
    // Plain text only: the console renders these strings as text, so an HTML tag would show up literally.
    {
      id: 'console-relay',
      illo: 'safe',
      title: 'Running your own relay',
      summary: 'A computer you own carries your church’s records. Three ways to set one up, and which to pick.',
      minutes: 4,
      blocks: [
        { type: 'p', text: 'A relay is the small server that carries your church’s chat, members and announcements. New churches start on the shared TrinityOne relay with nothing to set up. When you want everything on hardware you control, there are three ways to run one — pick by what computer you have.' },
        { type: 'list', items: [
          { lead: 'The TrinityOne Suite (recommended)', text: 'A desktop app for Windows, macOS and Linux. Install it, open it, and it runs the relay and the console together. Any computer you can leave switched on will do. Get it from the Downloads on the console’s home page or from trinityone.church.' },
          { lead: 'A Linux server (a Raspberry Pi, a mini-PC, an old laptop, a rented VPS)', text: 'For a box with no screen that must run on its own, day and night. A short install script sets the relay up as a service that starts at boot. The steps are below.' },
          { lead: 'Nothing you can leave on', text: 'Use the hosted console at app.trinityone.church instead. Your records live on our relays; you can move to the Suite later without losing anything.' },
        ] },
        { type: 'callout', tone: 'gold', text: 'On Linux, use the .deb. Ubuntu 22.04: double-click it. Ubuntu 24.04: double-clicking does nothing — open a terminal in your Downloads folder and run:  sudo apt install ./TrinityOne-Suite-linux-x86_64.deb' },
        { type: 'note', text: 'The AppImage has to be marked executable before it will run (right-click → Properties → allow executing as a program, or chmod +x). We have not tested it as thoroughly as the .deb.' },
        { type: 'steps', label: 'Installing on a Linux server — three commands, in this order', items: [
          'Download the installer to the server:  curl -fsSL -o install.sh https://github.com/TrinityOneAdmin/TrinityOne/releases/latest/download/install.sh',
          'Read it before you run it:  less install.sh   — near the top is the release key it checks every download against, with its fingerprint. That is the point of downloading it first: the script you can read is what decides what gets installed. The fingerprint must be the one below; if it is not, stop.',
          'Run it:  sudo bash install.sh   — it installs Node if needed, fetches the relay from the newest TrinityOne release on GitHub, checks the download’s signature against that key, sets it up as a service, and prints the address of the relay’s control panel and the admin token to unlock it.',
          'Finish in the browser: open the control panel it printed and paste the token. The installer asked for your church’s npub, so the relay already knows which church it serves; if you left that blank, add it under “Churches on this relay”.',
        ] },
        { type: 'callout', tone: 'sage', text: 'Release key fingerprint (SHA-256):  72eaf9dae5f094be4fc4162771465a68865a9ac350fd0ac4ef9d75e648a93383   The same number is what  bash install.sh --fingerprint  prints for the file you downloaded, and  sha256sum relay-app/release-pubkey.pem  gives for the key in the public repository at github.com/TrinityOneAdmin/TrinityOne. Three places; if they disagree, do not run the script.' },
        { type: 'dont', items: [
          'Don’t pipe the installer straight into sudo (curl … | sudo bash). It runs as root; read it first.',
          'Don’t drop the -L from curl: the GitHub address redirects, and without -L you save the redirect page instead of the script.',
        ] },
        { type: 'note', text: 'Whichever way you set it up, the last step is the same: in this console, Settings → Infrastructure → Add a relay, and enter the relay’s address. The Suite does this for you; a server box shows the address in its control panel.' },
        { type: 'tech', text: 'A server box takes its CODE from GitHub Releases — bundle.tgz and bundle.sig sit beside the Suite installers on each relay-v release, signed on the release host with the key whose fingerprint is above — and the member and steward apps it hands out from app.trinityone.church, which carries them and GitHub does not. The install script pins the release public key and verifies bundle.sig against bundle.tgz (Ed25519, openssl pkeyutl) before unpacking anything; the panel’s Update now does the same against the key the bundle carries. The Suite’s desktop installers are downloaded over HTTPS from GitHub Releases and are not code-signed; the Suite updates by installing a newer Suite, not through the relay’s update button.' },
      ],
    },
    {
      // B4 (owner Q4, 2026-11-20): the high-risk exception. Linked from the Community-relays switch (stew-dashboard.jsx).
      // A church in danger should connect only to relays it trusts and turn the automatic feature off — plain words, one
      // card. Every step here is true of the code: the switch writes publicAuto (opt-out), Remove tombstones the box so
      // no device re-adds it, and a relay holds the full copy of the church's records (A3).
      id: 'console-high-risk-relays',
      illo: 'safe',
      title: 'Churches in a high-risk situation',
      summary: 'If it would be dangerous for your records to reach a computer you don’t control, turn off automatic community relays and connect only to ones you trust.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'By default your church keeps a backup on a few community relays — other churches’ computers — so your records survive even if your own relay goes down. For most churches that is worth having. But a relay holds the full copy of your church’s records, and if your church is somewhere it would be dangerous for your records to sit on a computer you do not control, you should turn this off and connect only to relays you run or trust.' },
        { type: 'steps', label: 'Turning off automatic community relays', items: [
          'Open Settings → Infrastructure → Move or copy history, and find “Community relays”.',
          'Turn off “Use community relays automatically”. From then on, only relays you add yourself are used.',
          'If a community relay has already been added, open Settings → Infrastructure → Relays and Remove it. Removing it also tells your church’s devices to stop using it, and automatic community relays will not add it back. (You can still add it again yourself.)',
        ] },
        { type: 'note', text: 'What anyone running a relay can see is limited — your content and private messages are encrypted — but they can see who is in your church and that messages are being sent. Only connect to people you would trust with that.' },
      ],
    },
    {
      id: 'giving-records',
      illo: 'paper',
      title: 'Church finances & statements (for treasurers)',
      summary: 'An optional, private ledger for a church’s bookkeeping — money in and out, fund tracking, and shareable quarter or year statements.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'A church treasurer can turn on a private Finance desk in the steward console — a simple ledger for the church’s own bookkeeping. You record money in and out in plain language, and it keeps the accounting balanced underneath.' },
        { type: 'list', items: [
          { lead: 'Record money in & out', text: 'Log offerings, standing orders and bills against clear categories — no accounting jargon, no debits and credits to learn.' },
          { lead: 'Fund tracking', text: 'Keep general, designated (say, a building fund) and restricted funds apart, so you always know what each pot holds.' },
          { lead: 'Import a bank statement', text: 'Upload a CSV your bank exports, tick the lines to bring in, and it files them for you — lines you’ve already imported are flagged so nothing double-counts.' },
          { lead: 'Share a statement', text: 'Produce a summary for a quarter or a year — totals by category and fund — then download it as a PDF, copy it into a message, or post it to members. You choose what goes in.' },
          { lead: 'Export for your accountant', text: 'Export the full ledger as a CSV whenever you need it.' },
        ] },
        { type: 'callout', tone: 'gold', text: 'The books are your church’s private bookkeeping, encrypted to a key of their own — the relay only ever holds unreadable ciphertext. The people who can open them are you and anyone you have given <b>Finance</b> to; nobody else, including whoever runs the relay. A statement you choose to share carries totals only, never member names, so it’s safe to hand out or post.' },
        { type: 'note', text: 'More is on the way, all free: a balance sheet and trustees’ report, budgets, and regional giving-relief packs (like UK Gift Aid). Giving straight from your own phone wallet is a separate idea we’re still building — nothing to set up for it yet.' },
      ],
    },
    {
      id: 'steward',
      illo: 'qr',
      title: 'Help from a steward',
      summary: 'If setting up yourself feels daunting, you don’t have to do it alone.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'Nobody has to do this alone. Ask a leader or steward to sit with you for five minutes — on a Sunday, with your own phone in your hand. They walk you through it; the account is made on your phone and stays yours.' },
        { type: 'steps', label: 'With a steward beside you', items: [
          'Ask them for the church’s invite — a QR code (a square barcode) or a link.',
          'Point your camera at it, or tap the link. The Study Bible opens, already following your church.',
          'Choose a name, and they can help you write down your 12 words there and then.',
        ] },
        { type: 'callout', tone: 'sage', text: 'Writing the 12 words down together is the part worth their time. Nobody else — not your steward, not us — can recover your account without them, so the paper in your hand is the whole backup. Ask anyone at church; they’ll be glad to help.' },
      ],
    },
    // ── THE CONSOLE'S OWN ARTICLES ──────────────────────────────────────────────────
    // Written 2026-09-08. Until today the steward console showed eight of the articles above verbatim
    // (STEW_HELP_IDS, app/stew-help.jsx) under the line "the same words your members can read in their app".
    // Sharing the words is a real virtue and two of the eight keep it — 'console' and 'how-it-works' are the
    // same subject for both readers. The other six are addressed to a MEMBER, and a steward reads them as
    // being about the CHURCH. "Your 12 words" is the clearest case: lose a member's and one person is locked
    // out of one account; lose the church's and there is no church to go back to. The six below are the
    // console's own, and every navigation instruction in them was walked in a live console first. The member
    // versions above are untouched.
    {
      id: 'console-words',
      illo: 'shield',
      title: 'Your church’s recovery phrase',
      summary: 'Twelve words that are not your account — they are the church.',
      minutes: 3,
      star: true,
      blocks: [
        { type: 'p', text: 'There are two sets of twelve words in your life here, and they do very different jobs. The ones in your own member app are your personal account. These are the church’s — and whoever holds them is the church: they can post in its name, admit and remove people, and open what it has sealed.' },
        { type: 'callout', tone: 'clay', text: 'Lose your own words and you are locked out of one account. Lose the church’s and the church is not locked — it is gone. There is no way to move a church onto a new key, so you would be starting a different one: every member joins again from scratch, and anything sealed to the old key — private group chat, the books, sealed care records — stays sealed for good.' },
        { type: 'steps', label: 'Write them down — once, today', items: [
          'Settings → Master key → Church key → “Reveal recovery phrase”.',
          'Write the twelve words on paper, in order, by hand.',
          'Put the paper where your church already keeps the things it cannot replace — the safe, the deeds, the insurance file.',
          'Press “Hide”, and close the console.',
        ] },
        { type: 'dont', items: [
          'Don’t photograph them, and don’t put them in the church’s shared drive, email or WhatsApp.',
          'Don’t keep the only copy on the computer this console runs on — that is the one thing a fire, a theft or a dead hard disk takes with it.',
          'Don’t type them into anything but a TrinityOne console’s own “Restore from a recovery phrase” box.',
        ] },
        { type: 'rule', text: 'The phrase lives on paper, off this computer. While the key is held here the console can show it to you again — after that, nothing can.' },
        { type: 'note', text: 'The console PIN is not the phrase. The PIN encrypts the key on this computer and keeps a passer-by out of it. Forget the PIN and you restore from the phrase; lose the phrase and there is nothing to restore from.' },
        { type: 'note', text: 'If only one person can find that paper, the church depends on that one person being reachable. Churches settle this differently — a second copy with a trustee, a bank box, the safe two wardens can open. What matters is that it is a decision somebody made, rather than one nobody got round to.' },
        { type: 'tech', text: 'A standard BIP-39 mnemonic deriving the church’s secp256k1 key (NIP-06). Members and relays know the church by its public key, so a new key is a different church to every phone that has ever followed you — there is no server-side record to reset.' },
      ],
    },
    {
      id: 'console-restore',
      illo: 'phone',
      title: 'Moving the console, and putting people back',
      summary: 'A new computer, a relay starting empty, a member who lost their words — three jobs, three answers.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'Three different things go wrong here and they are often muddled together: the console moving to another computer, a relay starting empty, and a member losing their own twelve words. Only the last one is about somebody else.' },
        { type: 'steps', label: 'Put the church on another computer', items: [
          'Before you leave the old one: Settings → Church → Backup & data → “Back up church data”. That file is your messages, groups, plans and records.',
          'On the new computer: Settings → Master key → Church key → “Restore from a recovery phrase”, and type the twelve words. This computer is now the church — the same church, not a copy of it.',
          'If the relay here is starting empty, Settings → Infrastructure → Move or copy history → “Copy your history to…” brings the past across. The phrase brings back who you are; this brings back what was said.',
          'Set a console lock on the new computer while you are there — the same Church key panel.',
        ] },
        { type: 'callout', tone: 'clay', text: 'The recovery phrase is the only way back. A backup of your church’s data is well worth having and will not do this job: it rebuilds the records, but it cannot make a computer the church again. Without the phrase that file is a library nobody can add to under your church’s name.' },
        { type: 'p', text: 'When a member loses their twelve words it is a different job, and one only you can do. It does not restore their key — nobody can do that — it moves their seat in your church onto the key they have now, on your word that they are the same person.' },
        { type: 'steps', label: 'Reconnect a member', items: [
          'Members → find them in the list → “Reconnect”.',
          'On their new phone they choose “I’ve lost my 12 words”, which shows a code. Scan it, or paste it in.',
          'If their old phone was stolen rather than lost or broken, tick that box before you finish. Once they are reconnected the old entry leaves your Members list and you cannot block it afterwards.',
          'Press “Yes — this is…” and they are back in their place.',
        ] },
        { type: 'rule', text: 'You recognising them is the authorisation. There is deliberately no code or token to hand over, because such a token could be handed to the wrong person.' },
        { type: 'note', text: 'A reconnect moves the seat, not the key. Their name, their place in the church and their ordinary groups come with them, along with a child marking, a youth clearance or a parent link. Invite-only groups you add them to again by hand — open Groups. Their old private messages and any sealed care records stay unreadable, and nothing can bring those back.' },
        { type: 'note', text: 'If the member is marked as a child, the console will ask you to confirm with their parent or guardian first.' },
      ],
    },
    {
      id: 'console-steward',
      illo: 'qr',
      title: 'Sharing the load — adding a helper',
      summary: 'Give someone their own key and exactly the powers they need — and know what each one lets them see.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'You do not have to run everything, and you do not have to hand over the church to get help. A helper signs in with their own key and does only what you have given them. Take it back and it stops immediately.' },
        { type: 'steps', label: 'Add a helper', items: [
          'Settings → Helpers, then “Add a helper”. This shows an invite — a QR, or “Copy invite” to send as a short code.',
          'They open their own app and tap “Help run a church”, then scan or enter the invite. It is a public invite: no key of yours or theirs changes hands, and the app makes them their own key.',
          'They appear under “Requests to help”. Check the code is who you expect, then tap “Approve…”.',
          'Give them a name in your own words — the console won’t let you approve someone without one — and pick what they may do: a preset, or Custom to tick each capability. The default, General helper, covers care, groups & rotas and members, with no money, safeguarding or sealed rooms.',
        ] },
        { type: 'note', text: 'No camera at either end, or the person is already a member on this same device? “Advanced” on the Add-a-helper screen keeps the older ways — add by their own code, or pick a member — but the invite is the main path.' },
        { type: 'p', text: 'The presets bundle these capabilities for you — General helper, Finance helper, Safeguarding lead, or Full helper (everything except the church key) — and Custom opens the full list. Each capability says what they will SEE, not only what they may do, which is the part worth reading slowly, because you are deciding who may read something about a person in your congregation:' },
        { type: 'list', items: [
          { lead: 'Finance', text: 'The church books, funds and statements. They can see every entry the church has ever recorded — giving, salaries, benevolence — and add more.' },
          { lead: 'Care', text: 'Care needs, the care team, safety checks. They can see who has asked for help and what they asked for — often health, money or family trouble — and who is bringing meals.' },
          { lead: 'Safeguarding', text: 'Clearances, photo decisions and kids check-in. They can see who is marked as a child, which adults are cleared, guardians, and check-in records — only you can change those lists.' },
          { lead: 'Members', text: 'Admit people, set the join policy, reconnect someone who lost their words. They can see the whole membership list with real names, and who is waiting to join.' },
          { lead: 'Groups & rotas', text: 'Groups, rotas, services, events, posts. They can see every group including private ones, read what is said in them, and post to the whole church in its name.' },
          { lead: 'Sealed rooms', text: 'Locking a room so only its members can read it. Whoever locks a room holds its key — so they can see everything said inside it from then on. That is why it is its own separate tick rather than folded into Groups & rotas.' },
        ] },
        { type: 'note', text: 'A helper is not a second you. They cannot add other helpers, block or remove anyone, or change your relay settings — those stay with the key. So if you hand the welcoming to a volunteer, keep yourself reachable for the times it has to go the other way.' },
        { type: 'note', text: 'These limits are enforced by your church’s relay, each time it is asked — not by the app on a steward’s phone. That is what makes them hold even against a tampered app, but it also means they need a relay that knows how to check them. A relay running very old software may not check capabilities at all, and would quietly hand a helper everything regardless of what you ticked. The shared TrinityOne relay is always kept current; if your church runs its own, keeping it updated is what keeps these limits real.' },
        { type: 'callout', tone: 'clay', text: 'Handing over the recovery phrase is the other thing entirely, and it cannot be undone. It does not add a helper — it makes a second owner with exactly your powers, permanently. Settings → Master key → Hand over the church is where that lives, and it says so at the moment you would do it.' },
        { type: 'rule', text: 'If you might ever want it back, it is a helper. The phrase is for someone you would trust to be the church.' },
      ],
    },
    {
      id: 'console-care',
      illo: 'heart',
      title: 'Care: a request, then a need',
      summary: 'A request is someone asking you privately. Turn it into a need, and the church can sign up — then you can invite the people who offered.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'The Care page has two different things on it, and they come in order.' },
        { type: 'list', items: [
          { lead: 'A request for help', text: 'Someone has asked you, privately — only cleared stewards see it, never the church. You answer it: set up help, message them, or close it.' },
          { lead: 'A need', text: 'The visible version — a task with days the whole church can see and sign up to. You make one by tapping “Set up help” on a request, or “Start care” to open one from scratch (a meal train, lifts, visits). Pick the days and it goes up.' },
        ] },
        { type: 'p', text: '“Ready to help” lists members who tapped “I’m here to help”. “Invite to a need” asks one of them to take a day of an open need — so it stays greyed until a need with a free day exists. Nothing open yet? Start care, or set up help on a request, first.' },
        { type: 'note', text: 'A young person’s request is never turned into a need: it has no “Set up help” and stays confidential to cleared stewards. A need is a notice board the whole church reads — a child’s disclosure never belongs there.' },
      ],
    },
    {
      id: 'console-family-safety',
      illo: 'people',
      title: 'Keeping young people safe — what you set here',
      summary: 'Two buttons on the Members page, and one consequence most churches do not expect.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'Your church — not a tick-box — decides who is a child and which adults are cleared to work with young people, so the protection matches the care already taken in person. Nothing here is self-declared, and there is no “are you over 18?” question anywhere in the app.' },
        { type: 'steps', label: 'Mark a young person', items: [
          'Members → find them in the list → “Child”.',
          'A badge appears beside their name. That is the whole job.',
        ] },
        { type: 'list', items: [
          { lead: 'They see only child-safe groups', text: 'Their app shows just the groups you have marked safe for them. Adult spaces never appear.' },
          { lead: 'Private messages are blocked', text: 'A private message between a child and an adult is refused unless that adult is cleared for youth, or is the child’s linked parent.' },
          { lead: 'You are always reachable', text: 'A young person can always message the church itself if they need help.' },
          { lead: 'It explains itself to them, too', text: 'Their own profile tells them plainly what kind of account it is. A locked “Restricted” tag on someone they can’t message explains what they CAN still do, rather than just refusing silently — that is what stops a protection reading as the app being broken. An adult on the other end is only ever told that messages are limited, never that the other person is a child.' },
        ] },
        { type: 'steps', label: 'Clear an adult for youth work', items: [
          'Members → the adult’s row → “Clear for youth”.',
        ] },
        { type: 'callout', tone: 'clay', text: 'Your cleared list is also who can receive a request for help from a young person. Being on the care rota is not enough. If nobody in your church is cleared, no child in your church can ask for help through the app — the request has nowhere to go.' },
        { type: 'note', text: 'Settings → Congregation → Features → “Allow children’s photos” is off to begin with: children use a colour, initial or symbol instead. Photos are visible to your whole church, and you can switch this back off at any time.' },
        { type: 'note', text: 'This supports your church’s safeguarding — it doesn’t replace background checks, training, supervision or policy. Clear only adults who are already on your church’s cleared-worker list. If you’re ever concerned, speak to your church’s safeguarding lead.' },
        { type: 'note', text: 'Safeguarding is one of the grants you can give a steward, and it is worth knowing what it opens: who is marked as a child, which adults are cleared, who each child’s guardians are, and the check-in records with names, rooms and pickup codes. Only you can change those lists.' },
        { type: 'tech', text: 'This is enforced at the relay, not just hidden in the app: the minor and approved-adult lists are owner-only, and the write-policy blocks child↔adult direct messages and child posts to adult groups server-side, so a tampered or third-party client can’t get around it.' },
      ],
    },
    {
      id: 'console-scams',
      illo: 'noask',
      title: 'Staying safe from scams',
      summary: 'Your members are told nobody will ever need their words. Your seat is the exception — and that is the point.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'Members read a simple rule: nobody will ever need your twelve words. Yours is the one seat where that is not quite true — handing the church’s phrase to a new incumbent is a real thing you might one day do on purpose. That is exactly what makes this console worth attacking, so the rule you need is a slightly different one.' },
        { type: 'list', items: [
          { lead: 'Nobody legitimate ever asks for it remotely.', text: 'Not TrinityOne, not support, not a relay operator, not the diocese, not an email signed by the archdeacon. A handoff happens in person, to someone you already know, because you decided to do it — never because a message arrived asking for it.' },
          { lead: 'Urgency is the tell.', text: 'Every version of this comes with a deadline: an account closing, a migration tonight, a service that won’t run on Sunday. Nothing here has a deadline. A church that waits until Monday loses nothing.' },
          { lead: 'A helper does not need the key.', text: 'If someone genuinely needs to help you run the church, Settings → Helpers gives them their own access that you can take back. Anyone who tells you that won’t do, and it has to be the phrase, has just told you what they are after.' },
          { lead: 'Check on a channel they did not choose.', text: 'Ring the person back on the number you already had for them. A reply to the message, or a number printed inside it, proves nothing.' },
        ] },
        { type: 'rule', text: 'The phrase leaves this room one way only: on paper, to a person standing in front of you, because you decided to hand over the church.' },
        { type: 'note', text: 'The console is the church. Anyone who reaches this browser while it is unlocked can post in your church’s name, so the console lock matters nearly as much as the phrase — with a PIN set, the key is encrypted on this computer and locks again after ten minutes idle.' },
        { type: 'callout', tone: 'clay', text: 'If you think the phrase has been seen by someone it shouldn’t have been, there is nothing to revoke — the key cannot be changed. What you can do is tell the rest of your leadership straight away, and watch what gets posted in the church’s name. It is a far smaller problem while people know to expect it.' },
      ],
    },
    {
      id: 'console-giving-records',
      illo: 'paper',
      title: 'The church books (for treasurers)',
      summary: 'A private ledger for your church’s bookkeeping — money in and out, fund tracking, and statements you can share.',
      minutes: 2,
      blocks: [
        { type: 'p', text: 'Finance is already in the list down the side of this console — there is no switch to hunt for. It is your church’s own bookkeeping: you record money in and out in plain language, and it keeps the accounting balanced underneath.' },
        { type: 'list', items: [
          { lead: 'Record money in & out', text: 'Log offerings, standing orders and bills against clear categories — no accounting jargon, no debits and credits to learn.' },
          { lead: 'Fund tracking', text: 'Keep general, designated (say, a building fund) and restricted funds apart, so you always know what each pot holds.' },
          { lead: 'Import a bank statement', text: 'Upload a CSV your bank exports, tick the lines to bring in, and it files them for you — lines you’ve already imported are flagged so nothing double-counts.' },
          { lead: 'Share a statement', text: 'Produce a summary for a quarter or a year — totals by category and fund — then download it as a PDF, copy it into a message, or post it to members. You choose what goes in.' },
          { lead: 'Export for your accountant', text: 'Export the full ledger as a CSV whenever you need it.' },
        ] },
        { type: 'callout', tone: 'gold', text: 'The books are your church’s private bookkeeping, encrypted to a key of their own — the relay only ever holds unreadable ciphertext. The people who can open them are you and anyone you have given <b>Finance</b> to; nobody else, including whoever runs the relay. A statement you choose to share carries totals only, never member names, so it’s safe to hand out or post.' },
        { type: 'note', text: 'Finance is one of the grants under Settings → Helpers. Whoever holds it can see every entry the church has ever recorded — giving, salaries, benevolence — and add more. That is the right grant for a treasurer and a heavy one for anybody else.' },
        { type: 'note', text: 'More is on the way, all free: a balance sheet and trustees’ report, budgets, and regional giving-relief packs (like UK Gift Aid). Giving straight from a member’s own phone wallet is a separate idea we’re still building — nothing to set up for it yet.' },
      ],
    },
    // ── CHECK-IN, 2026-09-10 ──────────────────────────────────────────────────────────────────────────────
    // This article exists because three standing explainers were taken OFF the Check-in page. The owner's
    // direction that session: *"we need to cut down on the instructional copy in the ui itself. Use tool
    // tips and help docs for this kind of information imo."* — and on that page the copy was not merely
    // wordy, it was what overflowed the cards and painted over the controls underneath (measured 40 pairs of
    // text-on-text at 360px; the layout bug behind it is fixed too, in DashCheckin).
    //
    // WHAT IS HERE AND WHAT STAYED ON THE SCREEN. The two claims that stop a steward reaching a WRONG
    // conclusion were kept on the page in short form rather than moved here — that parents see nothing of
    // check-in in their own app (a leader who does not say so at the announcement sends the whole church
    // looking for a button that does not exist), and that session keys are minted only while this page is
    // open (a church that assumes otherwise finds its cleared helpers hold no key for a month of Sundays).
    // Everything below is the detail behind those: the desk routine, who can open a record, what a
    // clearance is and is not, and what a session key costs when it is replaced.
    {
      id: 'console-checkin',
      illo: 'people',
      title: 'Children’s check-in at the door',
      summary: 'A leader checks children in on this device, hands out pickup codes, and matches the code at collection.',
      minutes: 3,
      blocks: [
        { type: 'p', text: 'Check-in is a door operation. A leader stands at the children’s room with this console open, checks each child in, and gives the parent the pickup code. At collection you ask for the code, match it against the one on screen, and check the child out. Nobody has to have an app for any of it. The register lists who is still in the room rather than who arrived today, so an evening session that runs past midnight, or an overnight event, keeps everybody on it; a row that started on an earlier day says which day beside the arrival time, and one that is never checked out drops off on its own within about a day.' },
        { type: 'callout', tone: 'clay', text: 'A parent with the app sees their OWN children while they are checked in — the name and the pickup code — and nothing else: no register, no other family, no way to check a child out. A parent with no app, or one you checked in at the desk without them, sees nothing and is told to ask you for the code. Say both when you announce it.' },
        { type: 'steps', label: 'Before your first Sunday', items: [
          'Members → mark each child, and confirm who their guardians are. The register reads that list, so a child who is not marked cannot be checked in.',
          'Settings → Congregation → Features → “Kids check-in” must be on for the page to appear at all.',
          'Check-in → “Clear someone” for any children’s worker who is not already a safeguarding steward.',
        ] },
        { type: 'steps', label: 'On the day', items: [
          'Check-in → “Check a child in” → tap the child. A four-digit pickup code appears beside their name.',
          'Write the code on the parent’s slip, or ask them to note it.',
          'At collection: “Check out”, ask the parent for the code, and type it in. A code that does not match is not a reason to release the child.',
        ] },
        { type: 'list', items: [
          { lead: 'Who can open a record', text: 'You, anyone you have given Safeguarding to, a helper you have cleared who holds that session’s key, and the child’s own guardians as listed in Members. Nobody else — the relay included.' },
          { lead: 'What the relay holds', text: 'Ciphertext. The register is encrypted to your church’s safeguarding key, so a record is unreadable to whoever runs the machine it is stored on.' },
          { lead: 'The guardian list is the pickup list', text: 'Only adults appear on it. A child wrongly listed as another child’s guardian is never offered as the person who may collect them.' },
        ] },
        { type: 'p', text: 'A clearance is your church’s own sign-off for children’s work — the DBS or its local equivalent, the training, your safeguarding lead’s decision. The app does not check any of that and does not pretend to; it records the decision you have already made. The relay then re-checks the clearance on every single request, so withdrawing one ends that person’s access to every session at once, with nothing to un-send.' },
        { type: 'note', text: 'A clearance is not by itself a key on somebody’s phone. It says the church trusts them; the key is what actually opens a record, and it is issued separately by the console that holds the church key.' },
        { type: 'p', text: 'Each session gets its own key, wrapped to the people you have cleared and to your safeguarding stewards. This console issues them for the next fortnight whenever you open the Check-in page, and again whenever a clearance changes. If nobody opens it for a month, the Sundays in that month have no helper keys and the desk falls back to you and your safeguarding stewards — which is inconvenient and never blocks a check-in.' },
        { type: 'callout', tone: 'gold', text: 'Only the console holding the church key can issue a session key, because the key is wrapped by the church’s own key. A helper’s console can run the register perfectly well and cannot mint one. If a church is only ever opened by delegates, no session keys are issued at all and its cleared helpers are handed records their phone cannot open — the page says so when that is the case.' },
        { type: 'note', text: 'If this console cannot open a key that was already issued for a session, re-issuing gives that session a new one. Every check-in already written for it then stops being readable to cleared helpers for good — there is no re-wrap, because the old key is precisely the thing this console could not open. You and the church can still read those records in the register.' },
        { type: 'note', text: 'A church with no service in today’s calendar still checks children in. The records simply carry no session, so no HELPER can open them — you, your safeguarding stewards and the child’s own guardians still can, and the parent still gets their pickup code. Nothing about how your church runs its children’s work is assumed here, and nothing blocks a child being checked in.' },
        { type: 'tech', text: 'A check-in record is a relay-side gated document sealed THREE times: to the safeguarding capability ring (the church plus every steward holding Safeguarding) in its content, under the session key in a [\'ck\'] tag, and to each guardian the record names in one [\'gk\'] tag apiece. The relay admits a reader who is the church, a safeguarding steward, a guardian named in the record’s [\'p\'] tags, or an in-window cleared helper of the session in its [\'session\'] tag — checked at request time, never cached. A guardian copy, once published, cannot be withdrawn from that guardian: removing the link stops FUTURE records naming them, and the records they were already named on stay readable to them.' },
      ],
    },
    {
      id: 'console-import',
      illo: 'people',
      title: 'Bringing your people across',
      summary: 'Connect ChurchSuite (or a spreadsheet) and turn your existing people into ready-made accounts — you review every name, and who is a child, before anything is made.',
      minutes: 4,
      blocks: [
        // ---- GENERAL: true for any connector (and mostly for a spreadsheet) ----
        { type: 'p', text: 'Import reads the people out of your church software and turns them into ready-made accounts you review before anything is created. This works for any service TrinityOne can connect to, and for a plain spreadsheet. Connecting a live service (like ChurchSuite or Planning Center) needs the desktop Suite; a phone can’t reach them directly, so those options are greyed out there.' },
        { type: 'steps', label: 'In TrinityOne — the same for every source', items: [
          'Settings → Import, then pick your source: a spreadsheet, or a service to connect. A service asks for its sign-in details; a spreadsheet asks for the file.',
          'Choose what to bring in. People become accounts you review; groups and events (where a service has them) are previewed only for now.',
          'Review every name and who is a child. Children are flagged for you — check them before you continue. Nothing is created until the final step.',
        ] },
        { type: 'callout', tone: 'gold', text: 'If the connection can’t read one part — say your sign-in isn’t allowed to see Groups — that part is skipped and the rest still comes in. You’ll see a note naming what was skipped, with how to allow it or how to leave it out. This is the same for any service.' },
        { type: 'list', items: [
          { lead: 'People', text: 'Names, and whether each is a child. Photos come across when the service has them.' },
          { lead: 'A child is never assumed an adult', text: 'Children a service marks as children are flagged, and you confirm every mark before any account is made.' },
          { lead: 'Groups and events', text: 'Previewed with a count for now; publishing them into your church is a later step.' },
          { lead: 'Your sign-in details', text: 'A service’s secret is used once to sign in and is never stored; reconnecting means entering it again. The import only reads — it never changes your church software.' },
        ] },
        // ---- PER-SERVICE: each connector's own sign-in step (the general section ends above) ----
        { type: 'p', text: 'The rest of this guide covers each service’s own sign-in step — find yours below. Everything above is the same whichever you use.' },
        { type: 'note', text: 'Stuck finding your sign-in details? They live in your church software, not in TrinityOne — so that service’s own help pages or support desk are the best place to ask. We can’t see or reset them for you.' },
        { type: 'callout', tone: 'clay', text: 'ChurchSuite has two kinds of credential and only one works here. Create an API user, not an OAuth App. An OAuth App signs a person in; the import signs in as a read-only user with a Client ID and secret. If you see a screen asking for redirect URLs, you’re making the wrong thing.' },
        { type: 'steps', label: 'ChurchSuite — make the API user', items: [
          'Account → Users → add a User. Give them read (“Use”) access to the modules you want: Address Book and Children for people, Calendar for events, Small Groups for groups.',
          'Open that user’s page and turn on API access (you do this as an administrator).',
          'Sign in as that user, then go to My profile → Secrets. The identifier there is your Client ID; create a new secret for the Client Secret.',
        ] },
        { type: 'note', text: 'ChurchSuite: newly added records sit as Pending until you Process them, and the import only reads Active records. If a name is missing, check it isn’t still pending.' },
        { type: 'steps', label: 'Planning Center — make an access token', items: [
          'Go to api.planningcenteronline.com/personal_access_tokens and create a Personal Access Token.',
          'Paste its Application ID into Client ID, and its Secret into Client secret. There’s no OAuth App and no per-module permission to set — the token reads what your account can.',
        ] },
        { type: 'note', text: 'Planning Center is new and still being tried out during the pilot — if the connection doesn’t work yet, that’s why. Tell us and we’ll sort it.' },
        { type: 'tech', text: 'Connecting swaps your sign-in details for read access. ChurchSuite issues a short-lived OAuth2 client-credentials token scoped to Address Book, Children, Small Groups and Calendar, and caps it to what the API user may actually read — which is why a missing permission shows up as a skipped section rather than a failure. Planning Center uses the Personal Access Token directly (HTTP Basic), with no token step. Either way the desktop Suite makes the calls natively; a browser can’t, because the request would expose the secret to the page.' },
      ],
    },
  ],
  card: {
    title: 'Your TrinityOne account = your 12 words',
    lines: [
      { icon: 'paper', text: 'Write them on paper, in order. Keep the paper safe at home.' },
      { icon: 'noask', text: 'Never photograph, type online, or share them.' },
      { icon: 'phone', text: 'New phone? Use the 12 words to restore.' },
      { icon: 'shield', text: 'Anyone asking for your words is a scammer. The church will never ask.' },
    ],
  },
};
