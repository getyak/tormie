// Public copy only. The website and hosted Chat import the same dated edition.
export const reviewed = '2026-12-22';
export const docsURL = 'https://tormie.com/docs/';
const download = 'https://tormie.com/download/';

export const platforms = [
  {id:'web', name:'Web', status:'Web app', access:'public', detail:'Open the app in a browser and sign in. The sample workspace uses fictional notes.', url:'https://app.tormie.com/'},
  {id:'windows', name:'Windows', status:'Public preview', access:'public', detail:'Windows 11 x64. The preview installer is unsigned. The download page includes a SHA-256 checksum.', url:download+'#windows'},
  {id:'iphone', name:'iPhone', status:'App Store', access:'public', detail:'Requires iOS 26 or later. Availability varies by region.', url:'https://apps.apple.com/app/id6828768708'},
  {id:'mac', name:'Mac', status:'Apple silicon', access:'public', detail:'Download the signed, notarized app for macOS 14 or later. Unzip it and move Tormie to Applications.', url:download+'#mac'},
  {id:'watch', name:'Apple Watch', status:'iPhone companion', access:'companion', detail:'Requires watchOS 26 or later and the paired iPhone app. There is no standalone download.', url:download+'#watch'}
];

export const guides = {
  platforms: {
    title:'Platforms and access',
    intro:'Choose a way to use Tormie. A public preview may have fewer features than another client.',
    platforms, link:'Download options', url:download
  },
  notes: {
    title:'Save your first note',
    intro:'Sign in to the Web app and open Notes. Try a short line you will want to find again, such as “Try the riverside café next Saturday.”',
    steps:[
      'Type your note and select Save. Check the save status before leaving. If you chose Save only, you can ask a question later.',
      'For a voice note, allow microphone access, record, then stop and save. Play the recording to check it. Choose Transcribe where available to create a separate text layer.',
      'Search Notes for “riverside” to find the example. Open the original to edit it. A transcript or an AI reply can contain mistakes and leaves the recording intact.'
    ], link:'Open Tormie', url:'https://app.tormie.com/'
  },
  chat: {
    title:'Ask about a note',
    intro:'Open a saved note and start its discussion to keep a question tied to that source. Use the main conversation for questions across topics.',
    steps:[
      'Ask a specific question, such as “Which café did I want to try?” Send it when you are ready. Selecting a reference alone does not send a message.',
      'Open a citation to compare the reply with the version it used. If you edited the note later, check the current version too.',
      'If a reply sounds wrong, point out the incorrect detail and ask for the original wording. For current product availability, use the dated platform list above.'
    ], link:'Try a sample conversation', url:'https://tormie.com/playground/?platform=web'
  },
  import: {
    title:'Import from flomo',
    intro:'Keep your original flomo export. The Tormie command-line tool can preview a ZIP on your computer before you import it.',
    steps:[
      'Follow the CLI guide to install Tormie. Check the service address and signed-in account before choosing a destination.',
      'Run tormie import flomo --input export.zip --dry-run with your own ZIP path. Check the note count and any skipped items. To write the notes, replace --dry-run with --apply.',
      'Open a few imported notes and compare the dates, text and attachments with your export. Importing does not request AI replies or transcriptions. Keep private archives out of Chat.'
    ], link:'Read the CLI guide', url:'https://tormie.com/cli/'
  },
  capabilities: {
    title:'Check Agent access',
    intro:'An app connection belongs to your workspace. Each Agent has its own access to that connection.',
    steps:[
      'Open the Agent’s settings and check whether it uses workspace defaults, a custom selection or conversation only.',
      'Check the connection status and the operations granted to this Agent. For example, permission to read email does not grant permission to send it.',
      'If a tool is missing, check the selected Agent and chat mode. Reconnect an expired account through settings. Review the exact action and recipient before approving a send.'
    ]
  },
  sync: {
    title:'Find a missing note',
    intro:'If a note appears on one device but not another, keep the device with the original signed in. Avoid reinstalling while a save is pending.',
    steps:[
      'Compare the account and service address on both devices. A personal server and the hosted service have separate workspaces. Browser demos never sync.',
      'Reconnect the device with the original and check its save status. On the second device, clear active filters and search for a distinctive phrase.',
      'If it is still missing, contact support with the client versions, approximate save time and error message. Leave out passwords, tokens and private note content.'
    ], link:'Contact support', url:'https://tormie.com/support/'
  },
  privacy: {
    title:'Privacy and originals',
    intro:'Your saved words, original files, transcripts and AI interpretations are separate. You can check an interpretation against its source.',
    steps:[
      'Review AI processing settings before asking for a reply. Relevant conversation history and authorized material can be included with your question.',
      'Check Agent permissions before connecting an external service. Only approve requests whose destination and contents you understand.',
      'For a copy of your data or help with account deletion, follow the contact instructions in the app privacy notice.'
    ], link:'Read the app privacy notice', url:'https://tormie.com/app-privacy/'
  }
};
