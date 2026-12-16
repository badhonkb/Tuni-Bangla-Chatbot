const asPlain = text => text.normalize('NFC')
  .replace(/ড়/g, 'ড়').replace(/ঢ়/g, 'ঢ়').replace(/য়/g, 'য়')
  .replace(/[\u200b\u200c\u200d]/g, '').replace(/\s+/g, ' ').trim();

const aliases = new Map([
  ['dudh','দুধ'], ['doodh','দুধ'], ['dim','ডিম'], ['alu','আলু'],
  ['chini','চিনি'], ['chal','চাল'], ['tel','তেল'], ['lobon','লবণ'],
  ['peyaj','পেঁয়াজ'], ['piaj','পেঁয়াজ'],
  ['pauroti','পাউরুটি'], ['pauruti','পাউরুটি'], ['pora','পড়া'],
  ['porha','পড়া'], ['boi','বই'], ['apple','আপেল']
]);

export function key(text) {
  return asPlain(text).toLowerCase()
    .replace(/[।.!?؟,‘’“”"']/g,'')
    .split(/\s+/).map(word => aliases.get(word) || word).join(' ').trim();
}

export function findItem(items, name) {
  const wanted = key(name);
  if (!wanted) return null;
  const exact = items.find(item => key(item.name) === wanted);
  if (exact) return exact;
  const withSuffix = items.find(item => ['টা','টি','কে'].some(suffix => key(item.name) + suffix === wanted));
  if (withSuffix) return withSuffix;
  const matches = items.filter(item => key(item.name).split(' ').includes(wanted));
  return matches.length === 1 ? matches[0] : null;
}

const placePatterns = {
  shopping: /(?:আমার\s+)?(?:বাজার(?:ের|ে)?|শপিং|কেনাকাটা(?:র|য়|তে)?|bazar(?:er|e)?|bajar(?:er|e)?|shopping|grocery)(?:\s*(?:লিস্ট|তালিকা|ফর্দ|list)(?:ে|এ|য়|তে|ের|টা|টায়|e\b|\s+(?:e|a|theke|thekay|ta)\b)?)?/i,
  tasks: /(?:আমার\s+)?(?:আজকের\s+|আজ\s+|আজকে\s+|ajker\s+|aajker\s+|today'?s?\s+)?(?:কাজের\s*(?:লিস্ট|তালিকা)(?:ে|য়|তে|টা)?|কাজ(?:গুলো|টা|ের|ে)?|টাস্ক(?:ে|টা|গুলো)?|kajer\s+list(?:\s+e)?|kaj(?:e|er|gulo)?|tasks?(?:\s+list)?|to[ -]?do(?:\s+list)?)/i
};
const shoppingMention = /বাজার|শপিং|কেনাকাটা|\b(?:bazar(?:er|e)?|bajar(?:er|e)?|shopping|grocery|groceries)\b/i;
const taskMention = /আজকের|কাজ|টাস্ক|আজকে|\b(?:ajker|ajke|kaj(?:e|er|gulo)?|tasks?|to[ -]?do|today)\b/i;
const askList = /দেখাও|দেখি|দেখা যাবে|লিস্ট দেখ|তালিকা দেখ|কী কী|কি কি|কী বাকি|কি বাকি|কী আছে|কি আছে|কয়টা|কয়টি|কতগুলো|কতটা|বাকি আছে|কিনতে হবে|দেখাতে পারো|dekh(?:ao|aw|i|ate)|ki ki|ki ase|ki ache|koyta|show|what.?s|how many|list all/i;
const actionEnd = '(?:\\s*(?:করে দাও|করে দিও|করে দিন|করে দে|করে দাও তো|করেছি|করলাম|করো|করুন|কর|করি|হয়েছে|হয়ে গেছে|হল|হলো|করা হয়েছে|করে ফেলেছি|kore dao|kore daw|kore dio|koreci|korechi|korsi|korese|korece|korlam|koro|kori|kor|hoise|hoyese|hoye geche|dao|daw|দাও|দিও|দিন|দে))?(?=$|[\\s,।!?…:])';
const commands = {
  reopen: new RegExp('আবার চালু|বাতিল|আনচেক|অসম্পন্ন|শেষ হয়নি|হয়নি|হয় নাই|uncheck|reopen|undo|pending|আবার বাকি', 'i'),
  remove: new RegExp('(?:বাদ|সরিয়ে|মুছে ফেলো|মুছে ফেল|মুছতে চাই|মুছে|মুছো|ডিলিট|রিমুভ|\\bdelete|\\bremove|\\bbad|\\bmuche)' + actionEnd, 'i'),
  finish: new RegExp('(?:শেষ|সম্পন্ন|কমপ্লিট|কেনা শেষ|কিনেছি|কিনলাম|কিনে ফেলেছি|নিয়েছি|ডান|টিক|চেক করে ফেলেছি|done|finished|complete(?:d)?|shesh|sesh|kinechi|kinci|kinlam|bought)' + actionEnd, 'i'),
  add: new RegExp('(?:যোগ|অ্যাড|এড|রাখো|রাখুন|রাখ|লিখে রাখো|লিখে|তুলে|ঢুকিয়ে|\\badd|\\bjog|\\byog|\\brakho|\\brakhi|\\blikhe)' + actionEnd, 'i')
};

// Alternative phrasing can change a list only when the model and the command cue agree.
const inferredCommands = {
  add: /(?:অন্তর্ভুক্ত|জুড়ে|যুক্ত)\s*(?:করো|করে দাও|করে দিয়ো|দাও|দিও|রাখো)|\b(?:ontorbhukto|jukto|jure)\s*(?:koro|kore dao|kore daw|dao|daw|rakho)\b/i,
  remove: /কেটে\s*(?:দাও|দিও|ফেলো)|আর\s*রেখো\s*না|\b(?:kete\s+(?:dao|daw|felo)|ar\s+rekho\s+na)\b/i,
  finish: /(?:কেনা|নেওয়া|আনা)\s*(?:হয়েছে|হয়ে গেছে|হয়ে গেল)|সেরে\s*ফেলেছি|\b(?:kena|neowa|ana)\s*(?:hoise|hoyese|hoye gese|hoye gelo)\b/i,
};
const listMention = /লিস্ট|তালিকা|list|কাজ|বাজার|kaj|ফর্দ|\bfordo\b/i;

function cleanName(value, group) {
  let result = value
    .replace(/^(?:দয়া করে|অনুগ্রহ করে|প্লিজ|please|টুনি|tuni|আমি|আমার|একটা|একটি|নতুন করে|এবার|আর|ami|amar|ekta|নতুন কাজ)\s*[,:-]?\s+/i, '')
    .replace(/(?:\s|^)(?:থেকে|লিস্টে|তালিকায়|লিস্ট|তালিকা|theke|list e|list a|to my list|to the list|on my list|from my list|from|in my|to my|to the|in the|from the|in|to|my|a|e|ta|te|করে দাও|করে দিও|করো|করুন|দাও|দিও|করেছি|koro|daw|dao|kore daw|kore dao|korechi|please|প্লিজ|তো|আজকে|আজ|ajke|today)(?=\s|$)/gi, ' ')
    .replace(/^[,\s:·–−-]+|[,\s:·–−-]+$/g, '')
    .replace(/^(?:আমার|নতুন করে|আজকের|আমাকে|amar|ajker)\s+/i,'')
    .trim();
  if (group === 'tasks' && /^(?:নতুন কাজ|কাজ|kaj|task)$/i.test(result)) return '';
  return result;
}

export function understand(text, pending=null, predictedIntent=null) {
  const phrase = asPlain(text).replace(/[।.!?]+$/g, '').trim();
  const lower = phrase.toLowerCase();
  if (!phrase) return {action:'help'};
  if (/^(হাই|হ্যালো|হেলো|সালাম|আসসালামু আলাইকুম|hello|hi|hey|হাই টুনি|হ্যালো টুনি|কেমন আছো|কেমন আছ|সুপ্রভাত|টুনি|tuni)$/i.test(phrase)) return {action:'greet'};
  if (/^(ধন্যবাদ|থ্যাংকস|আচ্ছা|ঠিক আছে|ok|okay|thank you|thanks|thx|dhonnobad)$/i.test(phrase)) return {action:'thanks'};
  if (/ব্যবহার|সাহায্য|কী করতে পারো|কি করতে পারো|উদাহরণ|help|example/i.test(phrase)) return {action:'help'};
  if (/^(বাতিল|থাক|লাগবে না|না|cancel|no)$/i.test(phrase)) return {action:'cancel'};
  const explicitGroup = shoppingMention.test(lower) ? 'shopping' : taskMention.test(lower) ? 'tasks' : null;
  // A task can contain a verb, e.g. “রিপোর্ট শেষ করা যোগ করো”.
  const explicitAction = commands.add.test(phrase)
    ? 'add'
    : Object.keys(commands).find(name => commands[name].test(phrase));
  const matchingCue = Object.hasOwn(inferredCommands, predictedIntent)
    ? inferredCommands[predictedIntent]
    : null;
  const inferredAction = !explicitAction && !pending && matchingCue?.test(phrase)
    && (predictedIntent !== 'add' || explicitGroup) ? predictedIntent : null;
  const action = explicitAction || inferredAction;
  const contextForList = explicitGroup || listMention.test(phrase);
  if (!inferredAction && (askList.test(phrase) || (!action && contextForList && !pending))) {
    return {
      action:'show', group:explicitGroup,
      filter:/বাকি|বাকী|অসম্পন্ন|pending|baki|কিনতে হবে/.test(lower) ? 'open' : /কী কী শেষ|কি কি শেষ|সম্পন্ন|কোনগুলো শেষ|done/.test(lower) ? 'done' : 'all'
    };
  }
  if (!action && !pending) return {action:'unknown'};
  const chosen = action || pending.action;
  let group = explicitGroup || (action ? null : pending.group);
  let name = phrase;
  if (explicitAction) name = name.replace(commands[explicitAction],' ');
  if (inferredAction) name = name.replace(matchingCue,' ');
  if (explicitGroup) name = name.replace(placePatterns[explicitGroup],' ');
  name = cleanName(asPlain(name),group);
  if (chosen === 'add' && !group) {
    group = /^(দুধ|ডিম|চাল|আলু|লবণ|চিনি|আপেল|তেল|পেঁয়াজ|পাউরুটি|রুটি|মাছ|কলা|মাংস|পানি|চা|milk|eggs|rice)$/i.test(key(name)) ? 'shopping' : 'tasks';
  }
  if (chosen === 'add' && group === 'shopping') {
    const names = name.split(/\s*(?:[,，、]|\s+(?:ও|আর|এবং|and|ar|r|&)\s+)\s*/i).map(s => s.trim()).filter(Boolean);
    return {action:chosen,group,names};
  }
  return {action:chosen,group,names:name ? [name] : []};
}
