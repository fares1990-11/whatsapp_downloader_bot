const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const https = require('https');
const http = require('http');
const net = require('net');
const { exec } = require('child_process');

// إنشاء سيرفر ويب بسيط لاستقبال طلبات الاستضافة ومنع البوت من النوم (Keep-Alive)
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('البوت الشامل يعمل بنجاح 24/7! 🚀');
}).listen(PORT, () => {
    console.log(`>>> [SERVER] Internal Keep-Alive Server is running on port ${PORT}`);
});


// مسح القفل العالق تلقائياً لو تم إغلاقه بشكل غير صحيح سابقاً وحماية البوت من التعليق
const lockPath = path.join(__dirname, '.wwebjs_auth', 'session', 'SingletonLock');
if (fs.existsSync(lockPath)) {
    try { fs.unlinkSync(lockPath); } catch (e) {}
}

// دالة لتسجيل الأحداث في ملف نصي لتسهيل تتبع الأخطاء بدقة
function logToFile(msg) {
    try {
        const logLine = `[${new Date().toISOString()}] ${msg}\n`;
        fs.appendFileSync(path.join(__dirname, 'bot_log.txt'), logLine);
        console.log(`>>> [LOG] ${msg}`);
    } catch (e) {
        console.error('فشل حفظ السجل:', e.message);
    }
}

logToFile('تم بدء تشغيل كود البوت وجاري تهيئة الإعدادات...');

// دالة حل الـ DNS المشفر لتخطي حجب شركات الاتصالات في مصر تماماً عبر منفذ 443 المحمي مع منع اللوب اللانهائي بالكامل
async function resolveDnsOverHttps(hostname) {
    // إذا كان المدخل هو عنوان IP بالفعل أو من نطاقات الـ DNS نفسها، نرجعه مباشرة لمنع اللوب اللانهائي (Maximum call stack size exceeded)
    if (net.isIP(hostname) || hostname.includes('cloudflare-dns.com') || hostname.includes('dns.google') || hostname === '1.1.1.1' || hostname === '8.8.8.8') {
        return null;
    }
    try {
        // المحاولة الأولى: استخدام عنوان IP المباشر لـ Cloudflare لمنع اللوب اللانهائي تماماً
        const res = await axios.get(`https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`, {
            headers: { 'Accept': 'application/dns-json' },
            timeout: 3000,
            httpsAgent: new https.Agent({ rejectUnauthorized: false })
        });
        if (res.data && res.data.Answer && res.data.Answer.length > 0) {
            // التحقق من أنه عنوان IPv4 صحيح وليس تعليقاً
            const validIp = res.data.Answer.find(ans => ans.type === 1);
            if (validIp) return validIp.data;
        }
    } catch (e) {
        try {
            // المحاولة الثانية: استخدام عنوان IP المباشر لـ Google كخط دفاع ثاني
            const res = await axios.get(`https://8.8.8.8/resolve?name=${encodeURIComponent(hostname)}&type=A`, {
                timeout: 3000,
                httpsAgent: new https.Agent({ rejectUnauthorized: false })
            });
            if (res.data && res.data.Answer && res.data.Answer.length > 0) {
                const validIp = res.data.Answer.find(ans => ans.type === 1);
                if (validIp) return validIp.data;
            }
        } catch (err) {}
    }
    return null;
}

async function customLookup(hostname, options, callback) {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    }
    const wantAll = options && options.all;
    
    // التحقق الفوري لتخطي معالجة الـ IP الجاهز لمنع استهلاك الموارد واللوب اللانهائي
    if (net.isIP(hostname)) {
        if (wantAll) {
            callback(null, [{ address: hostname, family: 4 }]);
        } else {
            callback(null, hostname, 4);
        }
        return;
    }

    const ip = await resolveDnsOverHttps(hostname);
    if (ip) {
        if (wantAll) {
            callback(null, [{ address: ip, family: 4 }]);
        } else {
            callback(null, ip, 4);
        }
    } else {
        dns.lookup(hostname, options, callback);
    }
}

const customHttpsAgent = new https.Agent({ lookup: customLookup, keepAlive: true });
const customHttpAgent = new http.Agent({ lookup: customLookup, keepAlive: true });

axios.defaults.httpsAgent = customHttpsAgent;
axios.defaults.httpAgent = customHttpAgent;

// دالة لفك الروابط المختصرة ومتابعة التحويلات للحصول على الرابط الحقيقي والنهائي للفيديو (مثل روابط فيسبوك ومشاركتها)
async function expandUrl(url) {
    try {
        const res = await axios.get(url, {
            maxRedirects: 5,
            timeout: 5000,
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            httpsAgent: new https.Agent({ rejectUnauthorized: false })
        });
        return res.request.res.responseUrl || url;
    } catch (err) {
        return url;
    }
}

// دالة لتنظيف الرابط من أي بارامترات تتبع أو استعلام زائدة لضمان نجاح التحميل 100% بدون أخطاء قراءة السيرفرات
function cleanUrl(url) {
    try {
        const parsed = new URL(url);
        if (parsed.hostname.includes('facebook.com') || parsed.hostname.includes('instagram.com') || parsed.hostname.includes('tiktok.com') || parsed.hostname.includes('youtube.com') || parsed.hostname.includes('youtu.be')) {
            parsed.search = ''; // حذف علامات الاستفهام والتتبع تماماً مثل ?rdid= أو ?share_url=
        }
        return parsed.toString();
    } catch (e) {
        return url;
    }
}
// حماية البوت من أي كراش أو إغلاق مفاجئ بسبب مشاكل الشبكة أو Puppeteer
process.on('unhandledRejection', (reason, promise) => {
    console.error('>>> [CRITICAL] Unhandled Rejection at:', promise, 'reason:', reason);
});
process.on('uncaughtException', (err, origin) => {
    console.error('>>> [CRITICAL] Uncaught Exception:', err, 'origin:', origin);
});

// دالة التحميل الفائقة باستخدام أداة yt-dlp الذكية المدمجة بكوكيز المتصفح لتخطي حماية فيسبوك والمنصات الأخرى
function downloadWithYtdlp(url, destPath) {
    return new Promise((resolve, reject) => {
        console.log(`>>> [INFO] Attempting download with yt-dlp: ${url}`);
        // --cookies-from-browser chrome لجلب كوكيز المتصفح وتخطي حماية البوتات تماماً
        const cmd = `yt-dlp --cookies-from-browser chrome -f "best[ext=mp4][height<=1080]/best[ext=mp4]/best" -o "${destPath}" "${url}"`;
        exec(cmd, (error, stdout, stderr) => {
            if (error) {
                console.log(`>>> [WARNING] yt-dlp with Chrome cookies failed: ${error.message}. Retrying without cookies...`);
                const cmdNoCookies = `yt-dlp -f "best[ext=mp4][height<=1080]/best[ext=mp4]/best" -o "${destPath}" "${url}"`;
                exec(cmdNoCookies, (error2, stdout2, stderr2) => {
                    if (error2) {
                        console.log(`>>> [ERROR] yt-dlp failed completely: ${error2.message}`);
                        reject(error2);
                    } else {
                        console.log('>>> [SUCCESS] yt-dlp downloaded video successfully (without cookies)!');
                        resolve();
                    }
                });
            } else {
                console.log('>>> [SUCCESS] yt-dlp downloaded video successfully (with Chrome cookies)!');
                resolve();
            }
        });
    });
}

// دالة لتحميل الملفات محلياً بتجربة عدة بروكسيات بديلة في حال حظر شركة الاتصالات أو حدوث 403
async function downloadFile(url, destPath) {
    try {
        // المحاولة الأولى: تحميل مباشر بمهلة 10 ثواني
        const writer = fs.createWriteStream(destPath);
        const response = await axios({
            url,
            method: 'GET',
            responseType: 'stream',
            timeout: 10000,
            headers: { 'User-Agent': 'Mozilla/5.0' }
        });
        response.data.pipe(writer);
        return new Promise((resolve, reject) => {
            writer.on('finish', resolve);
            writer.on('error', reject);
        });
    } catch (err) {
        console.log('>>> [INFO] Direct download failed/blocked. Trying Proxy 1 (AllOrigins)...');
        try {
            const writer = fs.createWriteStream(destPath);
            const response = await axios({
                url: `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
                method: 'GET',
                responseType: 'stream',
                timeout: 20000,
                headers: { 'User-Agent': 'Mozilla/5.0' }
            });
            response.data.pipe(writer);
            return new Promise((resolve, reject) => {
                writer.on('finish', resolve);
                writer.on('error', reject);
            });
        } catch (err2) {
            console.log('>>> [INFO] Proxy 1 failed. Trying Proxy 2 (CodeTabs)...');
            try {
                const writer = fs.createWriteStream(destPath);
                const response = await axios({
                    url: `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
                    method: 'GET',
                    responseType: 'stream',
                    timeout: 20000,
                    headers: { 'User-Agent': 'Mozilla/5.0' }
                });
                response.data.pipe(writer);
                return new Promise((resolve, reject) => {
                    writer.on('finish', resolve);
                    writer.on('error', reject);
                });
            } catch (err3) {
                console.log('>>> [INFO] Proxy 2 failed. Trying Proxy 3 (CorsProxy)...');
                try {
                    const writer = fs.createWriteStream(destPath);
                    const response = await axios({
                        url: `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
                        method: 'GET',
                        responseType: 'stream',
                        timeout: 20000,
                        headers: { 'User-Agent': 'Mozilla/5.0' }
                    });
                    response.data.pipe(writer);
                    return new Promise((resolve, reject) => {
                        writer.on('finish', resolve);
                        writer.on('error', reject);
                    });
                } catch (err4) {
                    return Promise.reject(new Error('All download proxies failed'));
                }
            }
        }
    }
}


const isLinux = process.platform === 'linux';
const puppeteerArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-accelerated-2d-canvas',
    '--no-first-run',
    '--no-zygote',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-infobars',
    '--window-position=0,0',
    '--ignore-certificate-errors',
    '--ignore-certificate-errors-spki-list',
    '--disable-http2',
    '--js-flags="--max-old-space-size=256"' // تحديد حجم الذاكرة لتجنب الكراش في الاستضافات المجانية
];

const puppeteerConfig = {
    headless: true,
    args: puppeteerArgs,
    timeout: 60000
};

if (!isLinux) {
    puppeteerConfig.executablePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
}

const client = new Client({
    authStrategy: new LocalAuth(),
    authTimeoutMs: 0,
    puppeteer: puppeteerConfig
});

client.on('qr', (qr) => {
    logToFile('تم توليد باركود الـ QR. يرجى مسحه لتسجيل الدخول!');
    console.log('='.repeat(50));
    console.log('>>> [QR CODE] Scan the code below with your WhatsApp:');
    qrcode.generate(qr, { small: true });
    console.log('='.repeat(50));
});

client.on('ready', () => {
    logToFile('✅ تم الاتصال بالواتساب بنجاح! البوت الآن جاهز ويعمل في الخلفية لاستقبال الرسائل.');
    console.log('='.repeat(50));
    console.log('>>> [SUCCESS] WhatsApp Bot is now connected and ready!');
    console.log('='.repeat(50));
});

// دالة لتحميل فيديو التيك توك بدون علامة مائية
async function downloadTiktok(url) {
    try {
        // المحاولة الأولى: مباشر بمهلة 8 ثواني
        const response = await axios.get(`https://tikwm.com/api/?url=${url}`, { timeout: 8000 });
        if (response.data && response.data.code === 0) {
            return response.data.data.play; 
        }
    } catch (err) {
        console.log('>>> [INFO] TikTok API direct failed, trying proxy...');
        try {
            // المحاولة الثانية: عبر البروكسي لتخطي الحجب
            const response = await axios.get(`https://api.allorigins.win/raw?url=${encodeURIComponent(`https://tikwm.com/api/?url=${url}`)}`, { timeout: 15000 });
            let data = response.data;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch (e) {}
            }
            if (data && data.code === 0) {
                return data.data.play;
            }
        } catch (e) {
            console.error('خطأ في سحب التيك توك عبر البروكسي:', e.message);
        }
    }
    return null;
}

// دالة مخصصة لتحميل ميديا كوبالت (Cobalt) لتخطي حظر المنصات
async function downloadFromCobalt(url) {
    try {
        const payload = { url };
        const headers = {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        };
        const data = await axiosPostWithProxyFallback('https://api.cobalt.tools/api/json', payload, headers);
        if (data && data.url) return data.url;
        if (data && data.status === 'picker' && data.picker.length > 0) return data.picker[0].url;
    } catch (e) {
        console.error('خطأ في أداة كوبالت المخصصة:', e.message);
    }
    return null;
}

// دالة لتحميل فيديو الإنستجرام (Reels / Posts)
async function downloadInstagram(url) {
    console.log('>>> [INFO] Attempting Instagram download via Cobalt first...');
    try {
        // المحاولة الأولى: استخدام Cobalt المتفوق للأستقرام
        const cobaltUrl = await downloadFromCobalt(url);
        if (cobaltUrl) return cobaltUrl;
    } catch (e) {
        console.error('Cobalt Instagram attempt failed:', e.message);
    }

    console.log('>>> [INFO] Cobalt failed, falling back to traditional APIs...');
    const apis = [
        `https://api.sandipbgt.com/instagram?url=${url}`,
        `https://api.vyturex.com/instagram?url=${url}`
    ];
    
    for (const api of apis) {
        try {
            // مباشر
            const response = await axios.get(api, { timeout: 8000 });
            if (response.data && response.data.url) return response.data.url;
            if (response.data && response.data.video_url) return response.data.video_url;
        } catch (err) {
            console.log(`>>> [INFO] Instagram API direct failed, trying proxy...`);
            try {
                // عبر البروكسي
                const response = await axios.get(`https://api.allorigins.win/raw?url=${encodeURIComponent(api)}`, { timeout: 15000 });
                let data = response.data;
                if (typeof data === 'string') {
                    try { data = JSON.parse(data); } catch (e) {}
                }
                if (data && data.url) return data.url;
                if (data && data.video_url) return data.video_url;
            } catch (e) {
                console.error('خطأ في سحب إنستجرام عبر البروكسي:', e.message);
            }
        }
    }
    return null;
}

// دالة لجلب البيانات مع تخطي حجب الـ DNS المحلي (getaddrinfo ENOTFOUND) بتمرير الطلب لبروكسيات خارجية
async function axiosGetWithProxyFallback(url, timeout = 8000) {
    try {
        // المحاولة الأولى: مباشر
        const res = await axios.get(url, { timeout });
        return res.data;
    } catch (err) {
        console.log(`>>> [INFO] Direct GET failed for ${url} (${err.message}). Trying DNS Proxy Bypass...`);
        try {
            // المحاولة الثانية: عبر بروكسي AllOrigins الشهير (سيرفر خارجي يحل الـ DNS)
            const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
            const res = await axios.get(proxyUrl, { timeout: 15000 });
            let data = res.data;
            if (typeof data === 'string') {
                try { data = JSON.parse(data); } catch (e) {}
            }
            return data;
        } catch (err2) {
            console.log(`>>> [INFO] Proxy GET failed for ${url} (${err2.message}). Trying backup CorsProxy...`);
            try {
                const proxyUrl = `https://corsproxy.io/?url=${encodeURIComponent(url)}`;
                const res = await axios.get(proxyUrl, { timeout: 15000 });
                return res.data;
            } catch (err3) {
                throw err3;
            }
        }
    }
}

// دالة لإرسال طلبات POST مع كسر الحجب التلقائي
async function axiosPostWithProxyFallback(url, payload, headers, timeout = 8000) {
    try {
        const res = await axios.post(url, payload, { headers, timeout });
        return res.data;
    } catch (err) {
        console.log(`>>> [INFO] Direct POST failed for ${url} (${err.message}). Trying DNS Proxy POST Bypass...`);
        try {
            const proxyUrl = `https://corsproxy.io/?url=${encodeURIComponent(url)}`;
            const res = await axios.post(proxyUrl, payload, { headers, timeout: 15000 });
            return res.data;
        } catch (err2) {
            throw err2;
        }
    }
}

// دالة التحميل الشاملة والمحمية ضد كل أنواع الحظر والأعطال (تحتوي على 5 استراتيجيات بديلة)
async function downloadUniversal(url) {
    const strategies = [
        // الاستراتيجية 1: سيرفر Vyturex الشامل والحديث (سريع وممتاز لليوتيوب، فيسبوك، إنستجرام، وتيك توك)
        async () => {
            console.log('>>> Trying Strategy 1: Vyturex Unified (with DNS Bypass)...');
            const data = await axiosGetWithProxyFallback(`https://api.vyturex.com/downloader?url=${encodeURIComponent(url)}`);
            if (data && data.url) return data.url;
            throw new Error('Vyturex returned empty URL');
        },
        // الاستراتيجية 2: سيرفر Nocopyright الشامل والسريع
        async () => {
            console.log('>>> Trying Strategy 2: Nocopyright Unified (with DNS Bypass)...');
            const data = await axiosGetWithProxyFallback(`https://downloader.nocopyright.workers.dev/api/download?url=${encodeURIComponent(url)}`);
            if (data && data.url) return data.url;
            if (data && data.mp4) return data.mp4;
            throw new Error('Nocopyright returned empty URL');
        },
        // الاستراتيجية 3: سيرفر Cobalt المباشر والشهير
        async () => {
            console.log('>>> Trying Strategy 3: Cobalt Direct (with headers)...');
            const payload = { url };
            const headers = {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            };
            const data = await axiosPostWithProxyFallback('https://api.cobalt.tools/api/json', payload, headers);
            if (data && data.url) return data.url;
            if (data && data.status === 'picker' && data.picker.length > 0) return data.picker[0].url;
            throw new Error('Cobalt Direct returned empty URL');
        },
        // الاستراتيجية 4: سيرفر تيك توك المخصص (يعمل لروابط تيك توك فقط)
        async () => {
            if (!url.includes('tiktok.com')) throw new Error('Not a TikTok URL, skipping special TikTok scraper');
            console.log('>>> Trying Strategy 4: Dedicated TikWM (with DNS Bypass)...');
            const data = await axiosGetWithProxyFallback(`https://tikwm.com/api/?url=${url}`);
            if (data && data.code === 0 && data.data && data.data.play) return data.data.play;
            throw new Error('TikWM returned empty URL');
        },
        // الاستراتيجية 5: سيرفر إنستجرام المخصص (يعمل لروابط إنستجرام فقط)
        async () => {
            if (!url.includes('instagram.com')) throw new Error('Not an Instagram URL, skipping special Instagram scraper');
            console.log('>>> Trying Strategy 5: Dedicated Sandipbgt (with DNS Bypass)...');
            const data = await axiosGetWithProxyFallback(`https://api.sandipbgt.com/instagram?url=${url}`);
            if (data && data.url) return data.url;
            throw new Error('Sandipbgt returned empty URL');
        }
    ];

    for (let i = 0; i < strategies.length; i++) {
        try {
            const videoUrl = await strategies[i]();
            if (videoUrl) {
                console.log(`>>> [SUCCESS] Download URL fetched via Strategy ${i + 1}!`);
                return videoUrl;
            }
        } catch (err) {
            console.log(`>>> [WARNING] Strategy ${i + 1} failed: ${err.message}`);
        }
    }
    return null;
}


client.on('message_create', async msg => {
    const text = (msg.body || "").trim();
    if (text) {
        logToFile(`رسالة واردة من (${msg.from}) إلى (${msg.to}): "${text.substring(0, 150)}"`);
    }

    // تم إلغاء تجاهل الرسائل المرسلة منك (fromMe) لتتمكن من تشغيل البوت بإرسال الروابط في أي شات أو جروب مباشرة كما كنت تفعل سابقاً!
    // فقط نتأكد من عدم معالجة الرسائل إذا لم تكن تحتوي على رابط لمنع أي تكرار
    
    if (text === '/start' || text === 'ابدأ' || text === 'اوامر' || text === 'مساعدة') {
        msg.reply('👋 *أهلاً بك في بوت التحميل التلقائي الشامل والذكي!* 🎬\n\n📌 *طريقة الاستخدام:*\nأرسل لي أي رابط من أي منصة وسأقوم بتحميله وإرساله لك كفيديو مباشر فوراً:\n\n1️⃣ *تيك توك (TikTok / Kwai)* 🚀\n2️⃣ *إنستجرام (Instagram Reels/Posts / Threads)* 📸\n3️⃣ *يوتيوب (YouTube Videos/Shorts)* 🎥\n4️⃣ *فيسبوك (Facebook Videos)* 👥\n5️⃣ *تويتر/إكس (Twitter/X)* 🐦\n6️⃣ *سناب شات / ريديت / بنترست (Snapchat / Reddit / Pinterest)* 📌\n\n_البوت مدعوم بـ 5 أنظمة تحميل بديلة، ويدعم الفيديوهات والمساحات الكبيرة للأبد!_ 🔥\n\n👨‍💻 *المطور والمالك الرسمي للبوت:* `Rn Fares Hassan` ✨');
        return;
    }

    const lowerText = text.toLowerCase();
    if (lowerText.includes('المطور') || lowerText.includes('مين المطور') || lowerText.includes('صاحب البوت') || lowerText.includes('مين عملك') || lowerText.includes('developer') || lowerText.includes('fares hassan')) {
        msg.reply('👨‍💻 *المطور والمالك الرسمي والوحيد لهذا البوت هو:* \n\n✨ *Rn Fares Hassan* ✨');
        return;
    }

    // استخراج أي رابط موجود في الرسالة
    const urlMatch = text.match(/(https?:\/\/[^\s]+)/);
    if (urlMatch) {
        let url = urlMatch[0];
        
        // فك الرابط المختصر ومتابعة التحويلات للحصول على الرابط الحقيقي والكامل للفيديو تلقائياً
        url = await expandUrl(url);
        
        // تنظيف الرابط من معاملات التتبع لضمان نجاح التحميل 100%
        url = cleanUrl(url);
        
        // التعرف التلقائي الذكي والواسع على جميع المنصات في العالم
        let platformName = 'منصة خارجية 🔗';
        if (url.includes('tiktok.com')) platformName = 'تيك توك 🚀';
        else if (url.includes('instagram.com')) platformName = 'إنستجرام 📸';
        else if (url.includes('youtube.com') || url.includes('youtu.be')) platformName = 'يوتيوب 🎥';
        else if (url.includes('facebook.com') || url.includes('fb.watch') || url.includes('fb.com')) platformName = 'فيسبوك 👥';
        else if (url.includes('twitter.com') || url.includes('x.com')) platformName = 'تويتر/إكس 🐦';
        else if (url.includes('snapchat.com')) platformName = 'سناب شات 👻';
        else if (url.includes('reddit.com')) platformName = 'ريديت 🧡';
        else if (url.includes('pinterest.com') || url.includes('pin.it')) platformName = 'بنترست 📌';
        else if (url.includes('threads.net')) platformName = 'ثريدز 🧵';
        else if (url.includes('kwai.com') || url.includes('kuaishou.com')) platformName = 'كواي 📹';
        else if (url.includes('soundcloud.com')) platformName = 'ساوند كلاود 🎵';

        await msg.reply(`⏳ *جاري سحب الفيديو من ${platformName}... يرجى الانتظار ثواني.*`);
        
        const tempFile = path.join(__dirname, `temp_${Date.now()}.mp4`);
        let downloadSuccess = false;

        try {
            // الاستراتيجية الأساسية والفائقة: التحميل المباشر بـ yt-dlp المدمج بكوكيز كروم
            await downloadWithYtdlp(url, tempFile);
            downloadSuccess = true;
        } catch (ytdlpErr) {
            console.log('>>> [INFO] yt-dlp failed. Falling back to universal API strategies...');
            try {
                const videoUrl = await downloadUniversal(url);
                if (videoUrl) {
                    await downloadFile(videoUrl, tempFile);
                    downloadSuccess = true;
                }
            } catch (apiErr) {
                console.error('>>> [ERROR] All API fallback strategies failed too:', apiErr.message);
            }
        }

        if (downloadSuccess && fs.existsSync(tempFile)) {
            try {
                // حساب مساحة وحجم الفيديو بدقة
                const stats = fs.statSync(tempFile);
                const fileSizeInBytes = stats.size;
                const fileSizeInMegabytes = fileSizeInBytes / (1024 * 1024);
                console.log(`>>> [INFO] Downloaded video size: ${fileSizeInMegabytes.toFixed(2)} MB`);
                
                const media = MessageMedia.fromFilePath(tempFile);
                
                if (fileSizeInMegabytes >= 16) {
                    // إذا كان حجم الملف أكبر من 16 ميجابايت، نقوم بإرساله كمستند/ملف لتخطي حظر وحجم الواتساب القياسي بنجاح 100% حتى 100 ميجابايت!
                    await msg.reply(media, undefined, { 
                        sendMediaAsDocument: true, 
                        caption: `📥 *تم تحميل الفيديو بنجاح من ${platformName}!*\n\n📊 *الحجم:* ${fileSizeInMegabytes.toFixed(1)} ميجابايت.\n⚠️ تم إرساله كملف/مستند لتخطي قيود واتساب القياسية (16 ميجابايت) بنجاح ودون ضياع للجودة! ✨`
                    });
                } else {
                    // الفيديوهات العادية ترسل مباشرة لتفتح وتشغل داخل الشات تلقائياً
                    await msg.reply(media, undefined, { 
                        caption: `📥 *تم التحميل بنجاح من ${platformName} بواسطة البوت الشامل!*` 
                    });
                }
            } catch (error) {
                console.error('خطأ معالجة وإرسال ميديا المنصة الشاملة:', error);
                await msg.reply('❌ حدث خطأ أثناء معالجة وإرسال الفيديو. قد يكون حجمه كبيراً جداً على الواتساب (يتعدى 100 ميجابايت).');
            } finally {
                if (fs.existsSync(tempFile)) {
                    fs.unlinkSync(tempFile);
                }
            }
        } else {
            await msg.reply(`❌ عذراً، لم أتمكن من تحميل الفيديو من ${platformName}. تأكد من أن الرابط صحيح وصيغة الفيديو عامة وليست خاصة.`);
            if (fs.existsSync(tempFile)) {
                fs.unlinkSync(tempFile);
            }
        }
    }
}
);

client.initialize();
