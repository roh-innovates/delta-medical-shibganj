/* =====================================================================
 * Bangla / English language toggle
 * - Default language: Bangla (bn). The choice is saved in localStorage.
 * - Markup hooks:
 *     data-i18n="key"              → textContent
 *     data-i18n-html="key"         → innerHTML (trusted strings only)
 *     data-i18n-placeholder="key"  → placeholder attribute
 *     data-i18n-aria="key"         → aria-label attribute
 *     data-lang-btn="bn|en"        → toggle buttons
 * - Fires a "langchange" event on document so dynamic content can re-render.
 * ===================================================================== */
(function () {
  "use strict";

  var DICT = {
    bn: {
      "meta.title": "ডেলটা মেডিকেল সেন্টার এন্ড মা ও শিশু হাসপাতাল, শিবগঞ্জ | সিরিয়াল: ০১৭২৪-৩৬৩৮৩৮",
      "meta.desc": "শিবগঞ্জ, চাঁপাইনবাবগঞ্জের ডেলটা মেডিকেল সেন্টার এন্ড মা ও শিশু হাসপাতাল — মা ও শিশু সেবা, গাইনি, শিশু রোগ, ৪ডি আল্ট্রাসনোগ্রাফি, ডিজিটাল এক্স-রে, প্যাথলজি ও ২৪ ঘণ্টা জরুরি সেবা।",
      "skip": "মূল কন্টেন্টে যান",

      "top.emergency": "২৪ ঘণ্টা জরুরি সেবা",
      "top.hotline": "সিরিয়াল ও জরুরি:",
      "top.fb": "ফেসবুক পেজ",

      "brand.name": "ডেলটা মেডিকেল সেন্টার",
      "brand.sub": "এন্ড মা ও শিশু হাসপাতাল, শিবগঞ্জ",
      "brand.full": "ডেলটা মেডিকেল সেন্টার এন্ড মা ও শিশু হাসপাতাল",

      "nav.home": "হোম",
      "nav.doctors": "ডাক্তারবৃন্দ",
      "nav.checkSerial": "সিরিয়াল চেক",
      "nav.services": "সেবাসমূহ",
      "nav.serial": "সিরিয়াল",
      "nav.bookCta": "সিরিয়াল নিন",
      "nav.contact": "যোগাযোগ",
      "nav.call": "কল করুন",
      "nav.menu": "মেনু খুলুন",
      "nav.lang": "ভাষা পরিবর্তন",

      "hero.badge": "২৪/৭ জরুরি ও মা-শিশু চিকিৎসা সেবা",
      "hero.hotlineLabel": "২৪/৭ জরুরি হটলাইন",
      "hero.title1": "মা ও শিশুর নিরাপদ চিকিৎসা,",
      "hero.title2": "নির্ভুল পরীক্ষা — এক ছাদের নিচে",
      "hero.lead": "গর্ভকালীন সেবা, গাইনি ও শিশু বিশেষজ্ঞের পরামর্শ এবং আধুনিক ৪ডি আল্ট্রাসনোগ্রাফি, ডিজিটাল এক্স-রে ও প্যাথলজি — শিবগঞ্জের হাসপাতাল রোডে।",
      "hero.tagline": "আস্থার সাথে, স্বাস্থ্যসেবায় আপনার পাশে",
      "hero.call": "সিরিয়াল দিন — কল করুন",
      "hero.onlineSerial": "অনলাইনে সিরিয়াল নিন",
      "hero.viewDoctors": "বিশেষজ্ঞ ডাক্তার দেখুন",
      "hero.wa": "হোয়াটসঅ্যাপে সিরিয়াল",
      "hero.stat.doctors": "বিশেষজ্ঞ চিকিৎসক",
      "hero.stat.diag": "আধুনিক প্যাথলজি ও 4D USG",
      "hero.stat.emergency": "২৪/৭ জরুরি সেবা",
      "hero.stat.usg": "আল্ট্রাসনোগ্রাফি",
      "hero.stat.xray": "এক্স-রে",
      "hero.stat.xrayVal": "ডিজিটাল",
      "hero.outdoor": "বহিঃবিভাগ খোলা",
      "hero.outdoorTime": "প্রতিদিন সকাল ৯টা – রাত ৯টা",
      "hero.imgAlt": "শিবগঞ্জের হাসপাতাল রোডে ডেলটা মেডিকেল সেন্টার এন্ড মা ও শিশু হাসপাতাল ভবন",

      "info.em.title": "জরুরি বিভাগ ২৪ ঘণ্টা",
      "info.em.text": "দিন-রাত যেকোনো সময় কল করুন",
      "info.out.title": "বহিঃবিভাগ",
      "info.out.text": "প্রতিদিন সকাল ৯টা – রাত ৯টা",
      "info.loc.title": "ওয়াটার সাপ্লাই মোড়",
      "info.loc.text": "হাসপাতাল রোড, শিবগঞ্জ, চাঁপাইনবাবগঞ্জ",

      "doc.eyebrow": "বিশেষজ্ঞ চেম্বার",
      "doc.title": "ডাক্তারদের চেম্বার তালিকা",
      "doc.lead": "বিভাগ বা বার অনুযায়ী খুঁজুন, তারপর এক ট্যাপে সিরিয়াল দিন।",
      "doc.search": "ডাক্তারের নাম বা রোগ লিখে খুঁজুন",
      "doc.searchLabel": "ডাক্তার খুঁজুন",
      "doc.specialty": "বিভাগ",
      "doc.allSpecialties": "সব বিভাগ",
      "doc.day": "চেম্বারের বার",
      "doc.allDays": "সব দিন",
      "doc.today": "আজ",
      "doc.count": "{n} জন ডাক্তার পাওয়া গেছে",
      "doc.empty.title": "এই ফিল্টারে কোনো ডাক্তার পাওয়া যায়নি",
      "doc.empty.text": "অন্য বার বা বিভাগ বেছে নিন, অথবা রিসেপশনে কল করে জেনে নিন।",
      "doc.reset": "ফিল্টার মুছুন",
      "doc.note": "চেম্বারের সময় পরিবর্তন হতে পারে — আসার আগে কল করে সিরিয়াল নিশ্চিত করুন।",
      "doc.serial": "সিরিয়াল নিন",
      "doc.call": "কল",
      "doc.poster": "পোস্টার দেখুন",
      "doc.more": "বিস্তারিত",
      "doc.less": "সংক্ষেপে",
      "doc.schedule": "রোগী দেখার সময়",
      "doc.room": "কক্ষ নং",
      "doc.photoAlt": "{name} এর ছবি",

      "queue.title": "বর্তমান চেম্বার সিরিয়াল (Live Queue)",
      "queue.subtitle": "লাইভ আপডেট",
      "queue.refresh": "আপডেট",
      "queue.refreshing": "আপডেট হচ্ছে…",
      "queue.refreshAria": "লাইভ সিরিয়াল রিফ্রেশ করুন",
      "queue.updatedAt": "আপডেট: {time}",
      "queue.shortLabel": "চলছে",
      "queue.viewAll": "সব দেখুন",
      "queue.fabIdle": "লাইভ সিরিয়াল",
      "queue.fabLiveCount": "লাইভ সিরিয়াল ({n})",
      "queue.teaserIdle": "লাইভ চেম্বার সিরিয়াল দেখুন",
      "queue.teaserLive": "এখন চেম্বার চলছে — সিরিয়াল দেখুন",
      "queue.alreadyBooked": "ইতিমধ্যে বুক করেছেন?",
      "queue.checkMine": "আমার সিরিয়াল চেক করুন →",
      "queue.activeCount": "{n}টি চেম্বার চালু",
      "queue.standbyCount": "সব চেম্বার অপেক্ষমাণ",
      "queue.notStarted": "চেম্বার শুরু হয়নি",
      "queue.nowServing": "চলমান সিরিয়াল:",
      "slip.badgeLabel": "আপনার সিরিয়াল নম্বর",
      "slip.note": "চেম্বারে আসার সময় এই স্লিপটি রিসেপশনে দেখান",
      "slip.status.Pending": "অপেক্ষমাণ (রিসেপশন নিশ্চিত করবে)",
      "slip.status.Confirmed": "✓ রিসেপশন থেকে নিশ্চিতকৃত",
      "slip.status.Completed": "✓ সম্পন্ন",
      "slip.doctor": "ডাক্তার",
      "slip.dept": "বিভাগ",
      "form.viewSlip": "ডিজিটাল স্লিপ দেখুন",

      "svc.eyebrow": "বিভাগ ও ডায়াগনস্টিক",
      "svc.title": "আমাদের সেবাসমূহ",
      "svc.lead": "মা ও শিশুর পূর্ণাঙ্গ চিকিৎসা থেকে আধুনিক পরীক্ষা-নিরীক্ষা — সবকিছু এক জায়গায়।",
      "svc.mch.title": "মা ও শিশু বিভাগ",
      "svc.mch.text": "গর্ভবতী মা, নবজাতক ও শিশুর জন্য নিবেদিত সেবা — গাইনি ও শিশু বিশেষজ্ঞ একই হাসপাতালে।",
      "svc.gynae.title": "গাইনি ও প্রসূতি",
      "svc.gynae.text": "গর্ভকালীন চেকআপ, প্রসূতি সেবা ও স্ত্রী রোগের চিকিৎসা; বন্ধ্যাত্ব বিষয়ে প্রশিক্ষণপ্রাপ্ত বিশেষজ্ঞ।",
      "svc.peds.title": "শিশু রোগ",
      "svc.peds.text": "নবজাতক, শিশু ও কিশোর রোগ বিশেষজ্ঞ এবং শিশু সার্জনের পরামর্শ।",
      "svc.xray.title": "ডিজিটাল এক্স-রে",
      "svc.xray.text": "দ্রুত ও স্পষ্ট ডিজিটাল এক্স-রে ইমেজিং এবং রিপোর্ট।",
      "svc.usg.title": "৪ডি আল্ট্রাসনোগ্রাফি",
      "svc.usg.text": "গর্ভস্থ শিশুর ৪ডি স্ক্যান সহ সব ধরনের আল্ট্রাসাউন্ড পরীক্ষা।",
      "svc.lab.title": "প্যাথলজি ল্যাব",
      "svc.lab.text": "আধুনিক যন্ত্রপাতি সমৃদ্ধ ল্যাবে রক্ত, প্রস্রাব ও অন্যান্য পরীক্ষা।",
      "svc.em.title": "২৪/৭ জরুরি বিভাগ",
      "svc.em.text": "দিন-রাত ২৪ ঘণ্টা জরুরি বিভাগ, আবাসিক মেডিকেল অফিসার সহ।",
      "svc.cta": "সিরিয়াল দিন",
      "svc.more": "আরও বিশেষজ্ঞ চেম্বার",
      "svc.imgXray": "ডিজিটাল এক্স-রে রিপোর্টিং কক্ষ",
      "svc.imgUsg": "৪ডি আল্ট্রাসনোগ্রাফি পরীক্ষা চলছে",
      "svc.imgLab": "প্যাথলজি ল্যাবরেটরি",

      "gal.eyebrow": "হাসপাতালের পরিবেশ",
      "gal.title": "আমাদের আধুনিক চিকিৎসা পরিবেশ ও সুবিধা",
      "gal.lead": "রোগী ও পরিবারের আস্থার জন্য আমাদের অভ্যর্থনা কক্ষ, জীবাণুমুক্ত অপারেশন থিয়েটার, ৪ডি আল্ট্রাসনোগ্রাফি, অটোমেটেড ল্যাব ও চক্ষু ইউনিটের বাস্তব চিত্র।",
      "gal.zoom": "বড় করে দেখুন",
      "gal.1.tag": "রিসেপশন ও সেবা",
      "gal.1.title": "রিসেপশন ও আরামদায়ক অপেক্ষাগার",
      "gal.1.desc": "প্রশিক্ষিত নার্সিং ও রিসেপশন টিমের তত্ত্বাবধানে শৃঙ্খলাবদ্ধ রোগী সেবা ও অপেক্ষার পরিবেশ।",
      "gal.2.tag": "অপারেশন থিয়েটার",
      "gal.2.title": "জীবাণুমুক্ত অপারেশন থিয়েটার ও সার্জিক্যাল টিম",
      "gal.2.desc": "অত্যাধুনিক সার্জিক্যাল মাইক্রোস্কোপ ও অভিজ্ঞ বিশেষজ্ঞদের তত্ত্বাবধানে নিরাপদ অপারেশন।",
      "gal.3.tag": "৪ডি আল্ট্রাসনোগ্রাফি",
      "gal.3.title": "মহিলা সনোলজিস্টের তত্ত্বাবধানে ৪ডি স্ক্যান",
      "gal.3.desc": "মা ও গর্ভস্থ শিশুর নিরাপদ ও নির্ভুল ৪ডি আল্ট্রাসাউন্ড ও কালার ডপলার পরীক্ষা।",
      "gal.4.tag": "অটোমেটেড ল্যাব",
      "gal.4.title": "আধুনিক প্যাথলজি ও হরমোন অ্যানালাইজার ল্যাব",
      "gal.4.desc": "অটোমেটেড হরমোন ও বায়োকেমিস্ট্রি অ্যানালাইজারে দ্রুত ও নির্ভুল রিপোর্ট।",
      "gal.5.tag": "চক্ষু ইউনিট",
      "gal.5.title": "আধুনিক চক্ষু পরীক্ষা ও স্লিট-ল্যাম্প ইউনিট",
      "gal.5.desc": "স্লিট-ল্যাম্প মেশিন ও অভিজ্ঞ চক্ষু বিশেষজ্ঞের মাধ্যমে চোখের সূক্ষ্ম পরীক্ষা ও চিকিৎসা।",
      "gal.6.tag": "সামাজিক উদ্যোগ",
      "gal.6.title": "বিনামূল্যে মেডিকেল ক্যাম্প ও কমিউনিটি সেবা",
      "gal.6.desc": "শিবগঞ্জের সাধারণ মানুষের জন্য নিয়মিত ফ্রি মেডিকেল ক্যাম্প ও স্বাস্থ্যসচেতনতা কার্যক্রম।",

      "faq.eyebrow": "সাধারণ জিজ্ঞাসা",
      "faq.title": "রোগী ও অভিভাবকদের সাধারণ প্রশ্ন",
      "faq.lead": "অনলাইন সিরিয়াল, লাইভ চেম্বার ট্র্যাকিং, পরীক্ষা-নিরীক্ষা ও জরুরি সেবা সম্পর্কে প্রয়োজনীয় তথ্য।",
      "faq.helpTitle": "আরও কোনো প্রশ্ন আছে?",
      "faq.helpText": "যেকোনো তথ্য বা জরুরি পরামর্শের জন্য সরাসরি আমাদের রিসেপশন হটলাইনে কল করুন।",
      "faq.q1": "অনলাইনে সিরিয়াল বুক করবেন কীভাবে এবং এর জন্য কি কোনো ফি লাগে?",
      "faq.a1": "নিচের 'অনলাইনে সিরিয়াল বুক করুন' ফর্মে রোগীর নাম, মোবাইল নম্বর, পছন্দের ডাক্তার ও তারিখ দিয়ে জমা দিলেই সাথে সাথে আপনার ডিজিটাল সিরিয়াল স্লিপ (SL-XX) তৈরি হবে। অনলাইন সিরিয়াল বুকিং সম্পূর্ণ বিনামূল্যে করা যায়।",
      "faq.q2": "চেম্বারে আসার আগে আমার সিরিয়াল কতদূর চলছে তা কীভাবে জানবো?",
      "faq.a2": "চেম্বার শুরু হলেই ওয়েবসাইটের উপরের 'লাইভ চেম্বার সিরিয়াল' অংশে এবং নিচের ডান কোণায় থাকা 'লাইভ সিরিয়াল' বাটনে চলমান নম্বর দেখা যায়। এছাড়া 'আমার সিরিয়াল চেক করুন' অংশে মোবাইল নম্বর দিলেই আপনার আগে আর কতজন বাকি তা দেখতে পারবেন।",
      "faq.q3": "জরুরি বিভাগ ও মা-শিশু ডেলিভারি সেবা কি ২৪ ঘণ্টা খোলা থাকে?",
      "faq.a3": "হ্যাঁ, আমাদের জরুরি বিভাগ ও মা-শিশু প্রসূতি সেবা সপ্তাহে ৭ দিন, দিন-রাত ২৪ ঘণ্টা খোলা থাকে। যেকোনো জরুরি প্রয়োজনে ০১৭২৪-৩৬৩৮৩৮ অথবা ০১৭৯৬-৭৯৭৮৭৮ নম্বরে কল করুন।",
      "faq.q4": "৪ডি আল্ট্রাসনোগ্রাফি কি মহিলা চিকিৎসক দ্বারা করা হয় এবং রিপোর্ট কতক্ষণে পাওয়া যায়?",
      "faq.a4": "হ্যাঁ, গর্ভবতী মায়েদের জন্য মহিলা বিশেষজ্ঞ সনোলজিস্টের তত্ত্বাবধানে ৪ডি আল্ট্রাসনোগ্রাফি ও কালার ডপলার পরীক্ষা করা হয়। সাধারণত আল্ট্রাসাউন্ড, ডিজিটাল এক্স-রে ও অধিকাংশ প্যাথলজি রিপোর্ট একই দিনে দ্রুত সরবরাহ করা হয়।",
      "faq.q5": "বিশেষজ্ঞ ডাক্তাররা কোন কোন দিন বসেন এবং শুক্রবার কি চেম্বার চালু থাকে?",
      "faq.a5": "প্রতিটি ডাক্তারের নির্দিষ্ট রোগী দেখার দিন ও সময় উপরের 'ডাক্তারদের চেম্বার তালিকা' অংশে দেওয়া আছে—'চেম্বারের বার' ফিল্টার থেকে শুক্রবারসহ যেকোনো দিনের ডাক্তার সহজেই দেখতে পারবেন। আমাদের বহিঃবিভাগ প্রতিদিন সকাল ৯টা থেকে রাত ৯টা পর্যন্ত খোলা থাকে।",
      "faq.q6": "হাসপাতালের সঠিক ঠিকানা কোথায় এবং চেম্বারে আসার সময় কী সাথে আনবো?",
      "faq.a6": "আমাদের ঠিকানা: ওয়াটার সাপ্লাই মোড়, হাসপাতাল রোড, শিবগঞ্জ, চাঁপাইনবাবগঞ্জ। চেম্বারে আসার সময় আপনার ডিজিটাল সিরিয়াল স্লিপ (মোবাইলে স্ক্রিনশট বা প্রিন্ট), পূর্বের প্রেসক্রিপশন এবং পুরোনো টেস্ট রিপোর্ট থাকলে সাথে নিয়ে আসুন।",

      "form.eyebrow": "অনলাইন ও হোয়াটসঅ্যাপ সিরিয়াল",
      "form.title": "অনলাইনে সিরিয়াল বুক করুন",
      "form.lead": "ফর্মটি পূরণ করে সিরিয়াল বুক করুন — আপনার তথ্য সরাসরি হাসপাতালের রিসেপশন সিস্টেমে জমা হবে। চাইলে এক ট্যাপে হোয়াটসঅ্যাপেও পাঠাতে পারবেন।",
      "form.name": "রোগীর নাম",
      "form.namePh": "যেমন: রহিমা খাতুন",
      "form.phone": "মোবাইল নম্বর",
      "form.phonePh": "০১XXXXXXXXX",
      "form.target": "ডাক্তার / বিভাগ",
      "form.choose": "নির্বাচন করুন",
      "form.groupDoctors": "ডাক্তার",
      "form.groupDepts": "বিভাগ ও পরীক্ষা",
      "form.date": "পছন্দের তারিখ",
      "form.submit": "সিরিয়াল বুক করুন",
      "form.submitSaving": "সংরক্ষণ করা হচ্ছে…",
      "form.waDirect": "সরাসরি হোয়াটসঅ্যাপে সিরিয়াল পাঠান",
      "form.privacy": "আপনার তথ্য শুধুমাত্র হাসপাতালের সিরিয়াল বুকিংয়ের জন্য ব্যবহৃত হবে।",
      "form.err.name": "রোগীর নাম লিখুন",
      "form.err.phone": "সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (০১XXXXXXXXX)",
      "form.err.target": "ডাক্তার বা বিভাগ নির্বাচন করুন",
      "form.err.date": "আজ বা পরবর্তী কোনো তারিখ নির্বাচন করুন",
      "form.warnDay": "নোট: {doctor} সাধারণত {days} রোগী দেখেন। রিসেপশন আপনাকে সঠিক সময় জানিয়ে দেবেন।",
      "form.dayIs": "নির্বাচিত দিন: {day}",
      "form.sent": "হোয়াটসঅ্যাপ খোলা হচ্ছে… মেসেজটি পাঠাতে ‘Send’ চাপুন।",
      "form.successTitle": "আপনার সিরিয়াল অনুরোধ সফলভাবে জমা হয়েছে!",
      "form.successBody": "ধন্যবাদ, {name}। আপনার তথ্য আমাদের রিসেপশন তালিকায় যুক্ত হয়েছে (স্ট্যাটাস: অপেক্ষমাণ)। রিসেপশন শীঘ্রই আপনার নম্বরে যোগাযোগ করে সিরিয়াল নিশ্চিত করবে।",
      "form.successSummary": "{target} · তারিখ: {date}",
      "form.successWaBtn": "দ্রুত নিশ্চিতকরণে হোয়াটসঅ্যাপেও মেসেজ পাঠান",
      "form.bookAnother": "নতুন আরেকটি সিরিয়াল নিন",
      "form.dbErrorTitle": "অনলাইনে সংরক্ষণ করা যায়নি",
      "form.dbErrorBody": "দুঃখিত, এই মুহূর্তে সার্ভারে সংরক্ষণ করা যায়নি ({reason})। নিচের বাটনে চাপ দিয়ে সরাসরি হোয়াটসঅ্যাপে সিরিয়াল পাঠান অথবা রিসেপশনে কল করুন।",
      "form.tabBook": "নতুন সিরিয়াল বুক",
      "form.tabLookup": "আমার সিরিয়াল চেক",
      "form.duplicateTitle": "আপনার সিরিয়াল ইতিমধ্যেই বুক করা আছে!",
      "form.duplicateBody": "{name}, এই ডাক্তারের জন্য উক্ত তারিখে আপনার সিরিয়াল ({serial}) আগে থেকেই সংরক্ষিত আছে। নতুন করে ডুপ্লিকেট তৈরি না করে আগের ডিজিটাল স্লিপটি দেখানো হলো।",

      "lookup.title": "আমার সিরিয়াল চেক করুন",
      "lookup.lead": "বুকিংয়ের মোবাইল নম্বর দিন — আপনার সিরিয়াল স্ট্যাটাস, লাইভ অপেক্ষার অবস্থান ও ডিজিটাল স্লিপ দেখুন।",
      "lookup.dateLabel": "তারিখ (ঐচ্ছিক)",
      "lookup.dateHint": "খালি রাখলে আজ ও আসন্ন সব সিরিয়াল দেখাবে",
      "lookup.submit": "আমার সিরিয়াল খুঁজুন",
      "lookup.searching": "খোঁজা হচ্ছে…",
      "lookup.emptyTitle": "এই নম্বরে কোনো আসন্ন সিরিয়াল পাওয়া যায়নি",
      "lookup.emptyBody": "মোবাইল নম্বরটি সঠিক কিনা যাচাই করুন অথবা নিচের বাটনে নতুন সিরিয়াল বুক করুন।",
      "lookup.bookNow": "নতুন সিরিয়াল বুক করুন",
      "lookup.errorTitle": "সিরিয়াল চেক করা যায়নি",
      "lookup.errorBody": "এই মুহূর্তে সার্ভারের সাথে সংযোগ করা যায়নি ({reason})। অনুগ্রহ করে কিছুক্ষণ পর চেষ্টা করুন অথবা রিসেপশনে কল করুন।",
      "lookup.viewSlip": "স্লিপ দেখুন / প্রিন্ট",
      "lookup.nowServing": "বর্তমান সিরিয়াল: {serial}",
      "lookup.ahead": "আপনার আগে আর {n} জন বাকি",
      "lookup.yourTurn": "এখন আপনার সিরিয়াল চলছে — কক্ষে প্রবেশ করুন!",
      "lookup.passed": "আপনার সিরিয়াল নম্বর পার হয়ে গেছে — রিসেপশনে যোগাযোগ করুন",
      "lookup.notStarted": "চেম্বার এখনো শুরু হয়নি",
      "lookup.upcoming": "নির্ধারিত তারিখে চেম্বারের লাইভ সিরিয়াল এখানে দেখাবে",
      "lookup.status.Pending": "অপেক্ষমাণ",
      "lookup.status.Confirmed": "নিশ্চিত",
      "lookup.status.Completed": "সম্পন্ন",
      "lookup.status.Cancelled": "বাতিল",
      "lookup.cancelBtn": "সিরিয়াল বাতিল",
      "lookup.cancelling": "বাতিল হচ্ছে…",
      "lookup.cancelConfirm": "{doctor}-এর {date} তারিখের সিরিয়াল ({serial}) বাতিল করতে চান?",
      "lookup.cancelSuccess": "আপনার সিরিয়াল ({serial}) সফলভাবে বাতিল করা হয়েছে।",
      "lookup.cancelError": "সিরিয়াল বাতিল করা যায়নি: {reason}",

      "form.or": "হোয়াটসঅ্যাপ নেই? সরাসরি কল করুন",
      "form.callBox": "রিসেপশন হটলাইন",
      "form.steps1": "রোগীর তথ্য ও পছন্দের তারিখ দিন",
      "form.steps2": "অনলাইনে সিরিয়াল জমা দিন বা হোয়াটসঅ্যাপে পাঠান",
      "form.steps3": "রিসেপশন থেকে কল বা মেসেজে নিশ্চিতকরণ পান",
      "footer.admin": "স্টাফ / অ্যাডমিন লগইন",
      "wa.greet": "আসসালামু আলাইকুম, ডেলটা মেডিকেল সেন্টার।",
      "wa.intro": "আমি একটি সিরিয়াল নিতে চাই:",
      "wa.name": "রোগীর নাম",
      "wa.phone": "মোবাইল",
      "wa.target": "ডাক্তার/বিভাগ",
      "wa.date": "পছন্দের তারিখ",
      "wa.end": "অনুগ্রহ করে সিরিয়াল নিশ্চিত করুন। ধন্যবাদ।",
      "wa.quick": "আসসালামু আলাইকুম, আমি ডেলটা মেডিকেল সেন্টারে একটি সিরিয়াল নিতে চাই।",

      "contact.eyebrow": "যোগাযোগ",
      "contact.title": "ঠিকানা ও যোগাযোগ",
      "contact.address": "ঠিকানা",
      "contact.addressText": "ওয়াটার সাপ্লাই মোড়, হাসপাতাল রোড, শিবগঞ্জ, চাঁপাইনবাবগঞ্জ, বাংলাদেশ",
      "contact.hotlines": "সিরিয়াল ও জরুরি হটলাইন",
      "contact.hours": "সেবার সময়",
      "contact.hEm": "জরুরি বিভাগ",
      "contact.hEmVal": "২৪ ঘণ্টা, সপ্তাহে ৭ দিন",
      "contact.hOut": "বহিঃবিভাগ",
      "contact.hOutVal": "প্রতিদিন সকাল ৯টা – রাত ৯টা",
      "contact.hChamber": "বিশেষজ্ঞ চেম্বার",
      "contact.hChamberVal": "ডাক্তারের সময়সূচি অনুযায়ী",
      "contact.directions": "গুগল ম্যাপে দিকনির্দেশনা",
      "contact.fb": "ফেসবুকে আমাদের অনুসরণ করুন",
      "contact.mapTitle": "গুগল ম্যাপে ডেলটা মেডিকেল সেন্টারের অবস্থান",
      "footer.rights": "সর্বস্বত্ব সংরক্ষিত।",
      "footer.top": "উপরে যান",

      "mob.call": "কল",
      "mob.wa": "হোয়াটসঅ্যাপ",
      "mob.serial": "সিরিয়াল",
      "lb.close": "বন্ধ করুন",

      "phone1": "০১৭২৪-৩৬৩৮৩৮",
      "phone2": "০১৭৯৬-৭৯৭৮৭৮"
    },

    en: {
      "meta.title": "Delta Medical Center & Mother and Child Hospital, Shibganj | Serial: 01724-363838",
      "meta.desc": "Delta Medical Center & Mother and Child Hospital, Shibganj, Chapainawabganj — mother & child care, gynecology, pediatrics, 4D ultrasonography, digital X-ray, pathology and 24/7 emergency.",
      "skip": "Skip to main content",

      "top.emergency": "24/7 Emergency Service",
      "top.hotline": "Serial & Emergency:",
      "top.fb": "Facebook Page",

      "brand.name": "Delta Medical Center",
      "brand.sub": "& Mother and Child Hospital, Shibganj",
      "brand.full": "Delta Medical Center & Mother and Child Hospital",

      "nav.home": "Home",
      "nav.doctors": "Doctors",
      "nav.checkSerial": "Check Serial",
      "nav.services": "Services",
      "nav.serial": "Serial",
      "nav.bookCta": "Book Serial",
      "nav.contact": "Contact",
      "nav.call": "Call Now",
      "nav.menu": "Open menu",
      "nav.lang": "Change language",

      "hero.badge": "24/7 Emergency & Mother–Child Care",
      "hero.hotlineLabel": "24/7 Emergency Hotline",
      "hero.title1": "Safe care for mother & child,",
      "hero.title2": "accurate diagnostics — under one roof",
      "hero.lead": "Specialist maternity, gynaecology & pediatric consultations alongside 4D ultrasonography, digital X-ray, and pathology on Hospital Road, Shibganj.",
      "hero.tagline": "With trust, by your side in healthcare",
      "hero.call": "Call Now for Serial",
      "hero.onlineSerial": "Book Serial Online",
      "hero.viewDoctors": "View Specialists",
      "hero.wa": "WhatsApp Serial",
      "hero.stat.doctors": "Specialist Doctors",
      "hero.stat.diag": "Modern Lab & 4D USG",
      "hero.stat.emergency": "24/7 Emergency",
      "hero.stat.usg": "Ultrasonography",
      "hero.stat.xray": "X-Ray",
      "hero.stat.xrayVal": "Digital",
      "hero.outdoor": "Outdoor open",
      "hero.outdoorTime": "Daily 9 AM – 9 PM",
      "hero.imgAlt": "Delta Medical Center & Mother and Child Hospital building on Hospital Road, Shibganj",

      "info.em.title": "24-hour Emergency",
      "info.em.text": "Call any time, day or night",
      "info.out.title": "Outdoor (OPD)",
      "info.out.text": "Daily 9 AM – 9 PM",
      "info.loc.title": "Water Supply Mor",
      "info.loc.text": "Hospital Road, Shibganj, Chapainawabganj",

      "doc.eyebrow": "Specialist Chambers",
      "doc.title": "Doctor Chamber Directory",
      "doc.lead": "Filter by specialty or visiting day, then book your serial in one tap.",
      "doc.search": "Search by doctor name or condition",
      "doc.searchLabel": "Search doctors",
      "doc.specialty": "Specialty",
      "doc.allSpecialties": "All specialties",
      "doc.day": "Visiting day",
      "doc.allDays": "All days",
      "doc.today": "Today",
      "doc.count": "{n} doctors found",
      "doc.empty.title": "No doctor matches these filters",
      "doc.empty.text": "Try another day or specialty, or call reception to ask.",
      "doc.reset": "Clear filters",
      "doc.note": "Chamber times may change — please call to confirm your serial before visiting.",
      "doc.serial": "Book Serial",
      "doc.call": "Call",
      "doc.poster": "View poster",
      "doc.more": "Details",
      "doc.less": "Less",
      "doc.schedule": "Visiting hours",
      "doc.room": "Room No",
      "doc.photoAlt": "Photo of {name}",

      "queue.title": "Live Chamber Queue",
      "queue.subtitle": "Live updates",
      "queue.refresh": "Refresh",
      "queue.refreshing": "Updating…",
      "queue.refreshAria": "Refresh live queue",
      "queue.updatedAt": "Updated: {time}",
      "queue.shortLabel": "LIVE",
      "queue.viewAll": "View all",
      "queue.fabIdle": "Live Serial",
      "queue.fabLiveCount": "Live Serial ({n})",
      "queue.teaserIdle": "Check live chamber serial",
      "queue.teaserLive": "Chamber live now — tap to view",
      "queue.alreadyBooked": "Already booked?",
      "queue.checkMine": "Check My Serial →",
      "queue.activeCount": "{n} Chamber(s) Live",
      "queue.standbyCount": "Standby",
      "queue.notStarted": "চেম্বার শুরু হয়নি",
      "queue.nowServing": "চলমান সিরিয়াল:",
      "slip.badgeLabel": "Your Serial Number",
      "slip.note": "Please show this digital slip at reception when visiting",
      "slip.status.Pending": "Pending Confirmation",
      "slip.status.Confirmed": "✓ Confirmed by Reception",
      "slip.status.Completed": "✓ Completed",
      "slip.doctor": "Doctor",
      "slip.dept": "Department",
      "form.viewSlip": "View Digital Slip",

      "svc.eyebrow": "Departments & Diagnostics",
      "svc.title": "Our Services",
      "svc.lead": "From complete mother & child care to modern diagnostic tests — all in one place.",
      "svc.mch.title": "Mother & Child Care",
      "svc.mch.text": "Dedicated care for expecting mothers, newborns and children — gynae and child specialists in one hospital.",
      "svc.gynae.title": "Gynecology & Obstetrics",
      "svc.gynae.text": "Antenatal check-ups, obstetric care and women's health treatment, with an infertility-trained specialist.",
      "svc.peds.title": "Pediatrics",
      "svc.peds.text": "Consultations with newborn, child & adolescent specialists and a pediatric surgeon.",
      "svc.xray.title": "Digital X-Ray",
      "svc.xray.text": "Fast, clear digital X-ray imaging and reporting.",
      "svc.usg.title": "4D Ultrasonography",
      "svc.usg.text": "4D pregnancy scans and all routine ultrasound examinations.",
      "svc.lab.title": "Pathology Lab",
      "svc.lab.text": "Blood, urine and other tests in a lab with modern equipment.",
      "svc.em.title": "24/7 Emergency",
      "svc.em.text": "Round-the-clock emergency department with a resident medical officer.",
      "svc.cta": "Book serial",
      "svc.more": "More specialist chambers",
      "svc.imgXray": "Digital X-ray reporting room",
      "svc.imgUsg": "4D ultrasonography in progress",
      "svc.imgLab": "Pathology laboratory",

      "gal.eyebrow": "Hospital Environment",
      "gal.title": "Inside Our Clinical Facilities",
      "gal.lead": "Real glimpses of our reception lounge, sterile operation theater, 4D ultrasonography, automated pathology & hormone lab, and specialist eye unit.",
      "gal.zoom": "View photo",
      "gal.1.tag": "Reception & Care",
      "gal.1.title": "Welcoming Reception & Waiting Lounge",
      "gal.1.desc": "Organized patient reception and seating supported by our uniformed nursing and support team.",
      "gal.2.tag": "Operation Theater",
      "gal.2.title": "Sterile Operation Theater & Surgical Team",
      "gal.2.desc": "Precision surgical microscope and dedicated sterile team for safe specialist procedures.",
      "gal.3.tag": "4D Ultrasonography",
      "gal.3.title": "4D Scans by Female Sonologist",
      "gal.3.desc": "Comfortable, accurate 4D pregnancy scans and color Doppler ultrasonography.",
      "gal.4.tag": "Automated Lab",
      "gal.4.title": "Automated Pathology & Hormone Lab",
      "gal.4.desc": "Modern automated chemiluminescence hormone & biochemistry analyzers for fast, accurate reports.",
      "gal.5.tag": "Eye Care Unit",
      "gal.5.title": "Specialist Eye Checkup & Slit-Lamp Unit",
      "gal.5.desc": "Detailed ophthalmic slit-lamp examinations and specialist eye consultations.",
      "gal.6.tag": "Community Care",
      "gal.6.title": "Free Medical Camps & Outreach",
      "gal.6.desc": "Regular free medical camps serving families across Shibganj and surrounding areas.",

      "faq.eyebrow": "Common Questions",
      "faq.title": "Frequently Asked Questions",
      "faq.lead": "Quick answers about online serial booking, live queue tracking, diagnostics, and 24/7 emergency care.",
      "faq.helpTitle": "Still have a question?",
      "faq.helpText": "Call our reception desk directly for immediate guidance or urgent support.",
      "faq.q1": "How do I book a serial online, and is there any online booking fee?",
      "faq.a1": "Simply enter the patient's name, mobile number, preferred doctor or test, and date in the booking form below. You will receive an instant Digital Serial Slip (SL-XX) at no extra online booking fee.",
      "faq.q2": "How can I check live chamber progress before arriving?",
      "faq.a2": "When a doctor's chamber starts, live serial numbers appear in the 'Live Chamber Queue' bar and the corner 'Live Serial' button. You can also enter your phone number in 'Check My Serial' to see exactly how many patients are ahead of you.",
      "faq.q3": "Are the emergency department and maternity delivery services open 24/7?",
      "faq.a3": "Yes, our emergency department and mother & child maternity unit operate 24 hours a day, 7 days a week with a resident medical officer. Call 01724-363838 or 01796-797878 anytime.",
      "faq.q4": "Is 4D ultrasonography performed by a female specialist, and how soon are reports ready?",
      "faq.a4": "Yes, 4D pregnancy scans and color Doppler ultrasounds are performed by a female sonologist. Most ultrasound, digital X-ray, and routine pathology reports are delivered quickly on the same day.",
      "faq.q5": "Which days do specialists visit, and are chambers open on Fridays?",
      "faq.a5": "Each doctor's visiting days and hours are listed in the Doctor Chamber Directory above—use the Visiting Day filter to check Friday or any other day. Our outdoor (OPD) is open daily from 9 AM to 9 PM.",
      "faq.q6": "Where is the hospital located, and what should I bring to my visit?",
      "faq.a6": "We are located at Water Supply Mor, Hospital Road, Shibganj, Chapainawabganj. Please bring your Digital Serial Slip (screenshot or printed copy) along with any previous prescriptions or test reports.",

      "form.eyebrow": "Online & WhatsApp Serial",
      "form.title": "Book a Serial Online",
      "form.lead": "Fill in the form to book your serial — your request is saved directly to reception's system, and you can also send it via WhatsApp in one tap.",
      "form.name": "Patient name",
      "form.namePh": "e.g. Rahima Khatun",
      "form.phone": "Mobile number",
      "form.phonePh": "01XXXXXXXXX",
      "form.target": "Doctor / Department",
      "form.choose": "Select one",
      "form.groupDoctors": "Doctors",
      "form.groupDepts": "Departments & Tests",
      "form.date": "Preferred date",
      "form.submit": "Book Serial Online",
      "form.submitSaving": "Saving serial…",
      "form.waDirect": "Or Send Directly via WhatsApp",
      "form.privacy": "Your details are used solely by hospital reception to manage your appointment.",
      "form.err.name": "Please enter the patient's name",
      "form.err.phone": "Enter a valid 11-digit mobile number (01XXXXXXXXX)",
      "form.err.target": "Please select a doctor or department",
      "form.err.date": "Please pick today or a future date",
      "form.warnDay": "Note: {doctor} usually sees patients on {days}. Reception will tell you the right time.",
      "form.dayIs": "Selected day: {day}",
      "form.sent": "Opening WhatsApp… tap ‘Send’ to deliver your message.",
      "form.successTitle": "Your serial request has been booked!",
      "form.successBody": "Thank you, {name}. Your request has been saved to our reception queue (Status: Pending). Reception will contact your phone shortly to confirm.",
      "form.successSummary": "{target} · Date: {date}",
      "form.successWaBtn": "Also Send on WhatsApp for Instant Confirmation",
      "form.bookAnother": "Book another serial",
      "form.dbErrorTitle": "Could not save online right now",
      "form.dbErrorBody": "Sorry, the online booking could not be saved ({reason}). Please tap below to send your serial via WhatsApp or call reception directly.",
      "form.tabBook": "Book New Serial",
      "form.tabLookup": "Check My Serial",
      "form.duplicateTitle": "You already have a serial booked!",
      "form.duplicateBody": "{name}, your serial ({serial}) for this doctor and date is already active. Instead of creating a duplicate, your existing digital slip is shown below.",

      "lookup.title": "Check My Serial",
      "lookup.lead": "Enter the mobile number used for booking to view your serial status, live waiting position, and digital slip.",
      "lookup.dateLabel": "Date (optional)",
      "lookup.dateHint": "Leave blank to see today's and upcoming serials",
      "lookup.submit": "Find My Serial",
      "lookup.searching": "Searching…",
      "lookup.emptyTitle": "No upcoming serial found for this number",
      "lookup.emptyBody": "Please double-check your mobile number or tap below to book a new serial.",
      "lookup.bookNow": "Book a New Serial",
      "lookup.errorTitle": "Could not check serial right now",
      "lookup.errorBody": "Unable to reach the server ({reason}). Please try again shortly or call reception.",
      "lookup.viewSlip": "View / Print Slip",
      "lookup.nowServing": "Now serving: {serial}",
      "lookup.ahead": "{n} patient(s) ahead of you",
      "lookup.yourTurn": "It's your turn now — please proceed to the chamber!",
      "lookup.passed": "Your serial has passed — please contact reception",
      "lookup.notStarted": "Chamber not started yet",
      "lookup.upcoming": "Live waiting position will appear on the appointment date",
      "lookup.status.Pending": "Pending",
      "lookup.status.Confirmed": "Confirmed",
      "lookup.status.Completed": "Completed",
      "lookup.status.Cancelled": "Cancelled",
      "lookup.cancelBtn": "Cancel Serial",
      "lookup.cancelling": "Cancelling…",
      "lookup.cancelConfirm": "Cancel your serial ({serial}) with {doctor} on {date}?",
      "lookup.cancelSuccess": "Your serial ({serial}) has been cancelled.",
      "lookup.cancelError": "Could not cancel serial: {reason}",

      "form.or": "No WhatsApp? Call us directly",
      "form.callBox": "Reception hotline",
      "form.steps1": "Enter patient details & preferred date",
      "form.steps2": "Submit online or send via WhatsApp",
      "form.steps3": "Get confirmation from reception",
      "footer.admin": "Staff / Admin Login",
      "wa.greet": "Assalamu Alaikum, Delta Medical Center.",
      "wa.intro": "I would like to book a serial:",
      "wa.name": "Patient name",
      "wa.phone": "Mobile",
      "wa.target": "Doctor/Department",
      "wa.date": "Preferred date",
      "wa.end": "Please confirm the serial. Thank you.",
      "wa.quick": "Assalamu Alaikum, I would like to book a serial at Delta Medical Center.",

      "contact.eyebrow": "Contact",
      "contact.title": "Location & Contact",
      "contact.address": "Address",
      "contact.addressText": "Water Supply Mor, Hospital Road, Shibganj, Chapainawabganj, Bangladesh",
      "contact.hotlines": "Serial & emergency hotlines",
      "contact.hours": "Hours",
      "contact.hEm": "Emergency",
      "contact.hEmVal": "24 hours, 7 days a week",
      "contact.hOut": "Outdoor (OPD)",
      "contact.hOutVal": "Daily 9 AM – 9 PM",
      "contact.hChamber": "Specialist chambers",
      "contact.hChamberVal": "As per each doctor's schedule",
      "contact.directions": "Get directions on Google Maps",
      "contact.fb": "Follow us on Facebook",
      "contact.mapTitle": "Location of Delta Medical Center on Google Maps",
      "footer.rights": "All rights reserved.",
      "footer.top": "Back to top",

      "mob.call": "Call",
      "mob.wa": "WhatsApp",
      "mob.serial": "Serial",
      "lb.close": "Close",

      "phone1": "01724-363838",
      "phone2": "01796-797878"
    }
  };

  var STORAGE_KEY = "dmc-lang";
  var BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

  function readSaved() {
    try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; }
  }
  function save(lang) {
    try { localStorage.setItem(STORAGE_KEY, lang); } catch (e) { /* private mode */ }
  }

  var I18N = {
    lang: readSaved() === "en" ? "en" : "bn",

    t: function (key, vars) {
      var str = (DICT[I18N.lang] && DICT[I18N.lang][key]) || DICT.bn[key] || key;
      if (vars) {
        Object.keys(vars).forEach(function (k) {
          str = str.split("{" + k + "}").join(vars[k]);
        });
      }
      return str;
    },

    /** Convert ASCII digits to Bangla digits when in Bangla mode. */
    num: function (value) {
      var s = String(value);
      if (I18N.lang !== "bn") return s;
      return s.replace(/[0-9]/g, function (d) { return BN_DIGITS[+d]; });
    },

    /** Convert Bangla digits to ASCII (for parsing user input). */
    toAscii: function (value) {
      return String(value).replace(/[০-৯]/g, function (d) { return String(BN_DIGITS.indexOf(d)); });
    },

    apply: function () {
      var root = document.documentElement;
      root.lang = I18N.lang;

      document.querySelectorAll("[data-i18n]").forEach(function (el) {
        el.textContent = I18N.t(el.getAttribute("data-i18n"));
      });
      document.querySelectorAll("[data-i18n-html]").forEach(function (el) {
        el.innerHTML = I18N.t(el.getAttribute("data-i18n-html"));
      });
      document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
        el.setAttribute("placeholder", I18N.t(el.getAttribute("data-i18n-placeholder")));
      });
      document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
        el.setAttribute("aria-label", I18N.t(el.getAttribute("data-i18n-aria")));
      });
      document.querySelectorAll("[data-i18n-alt]").forEach(function (el) {
        el.setAttribute("alt", I18N.t(el.getAttribute("data-i18n-alt")));
      });
      document.querySelectorAll("[data-i18n-title]").forEach(function (el) {
        el.setAttribute("title", I18N.t(el.getAttribute("data-i18n-title")));
      });

      document.title = I18N.t("meta.title");
      var desc = document.querySelector('meta[name="description"]');
      if (desc) desc.setAttribute("content", I18N.t("meta.desc"));

      document.querySelectorAll("[data-lang-btn]").forEach(function (btn) {
        var active = btn.getAttribute("data-lang-btn") === I18N.lang;
        btn.setAttribute("aria-pressed", active ? "true" : "false");
        btn.classList.toggle("is-active", active);
      });

      document.dispatchEvent(new CustomEvent("langchange", { detail: { lang: I18N.lang } }));
    },

    set: function (lang) {
      I18N.lang = lang === "en" ? "en" : "bn";
      save(I18N.lang);
      I18N.apply();
    }
  };

  window.I18N = I18N;
})();
