const express = require('express');
const pino = require('pino');
const fs = require('fs');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    delay
} = require('@whiskeysockets/baileys');

const app = express();
const PORT = process.env.PORT || 3000;

let sock;
let pairingCode = '';
let botStatus = 'جاهز للربط. أدخل رقم الهاتف بالأسفل.';
let isConnected = false;

// إعدادات الحماية لكل جروب
const groupSettings = {};

function getSettings(groupId) {
    if (!groupSettings[groupId]) {
        groupSettings[groupId] = {
            antiLink: true,      // منع الروابط مفعل تلقائياً
            antiContact: true,   // حذف جهات الاتصال مفعل تلقائياً
            welcome: true        // الترحيب التلقائي
        };
    }
    return groupSettings[groupId];
}

// 1. واجهة موقع الربط برمز الـ 8 أرقام
app.get('/', (req, res) => {
    let html = `<html dir="rtl"><head><title>Zenon Bot - الربط برقم الهاتف</title>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
        body { font-family: Tahoma, sans-serif; text-align: center; background: #0d1117; color: #c9d1d9; padding: 30px 15px; }
        .card { background: #161b22; border: 1px solid #30363d; padding: 30px; border-radius: 12px; max-width: 450px; margin: auto; box-shadow: 0 4px 12px rgba(0,0,0,0.5); }
        h1 { color: #58a6ff; margin-bottom: 10px; }
        .status { padding: 12px; border-radius: 6px; background: #21262d; margin: 15px 0; font-weight: bold; color: #e6edf3; }
        input { width: 90%; padding: 12px; margin: 10px 0; border-radius: 6px; border: 1px solid #30363d; background: #0d1117; color: #fff; font-size: 16px; text-align: center; direction: ltr; }
        button { width: 95%; padding: 12px; background: #238636; color: #fff; border: none; border-radius: 6px; font-size: 16px; font-weight: bold; cursor: pointer; margin-top: 10px; }
        button:hover { background: #2ea043; }
        .code-box { font-size: 28px; letter-spacing: 4px; font-weight: bold; color: #3fb950; background: #0d1117; padding: 15px; border: 2px dashed #3fb950; border-radius: 8px; margin: 20px 0; direction: ltr; }
        .note { font-size: 13px; color: #8b949e; margin-top: 10px; }
    </style></head><body>
    <div class="card">
        <h1>🤖 Zenon Bot</h1>
        <p>الربط المباشر برمز الاقتران (8 أرقام)</p>
        <div class="status">${botStatus}</div>`;

    if (!isConnected) {
        html += `
        <form action="/pair" method="GET">
            <input type="text" name="number" placeholder="مثال: 201012345678" required />
            <button type="submit">استخراج رمز الربط (8 أرقام)</button>
        </form>
        <div class="note">اكتب رقم الواتساب مع رمز الدولة بدون علامة + أو أصفار في البداية.</div>`;
    }

    if (pairingCode && !isConnected) {
        html += `
        <p style="margin-top:20px;">افتح واتساب > <b>الأجهزة المرتبطة</b> > <b>ربط جهاز</b> > <b>الربط برقم الهاتف بدلاً من ذلك</b>، وأدخل هذا الرمز:</p>
        <div class="code-box">${pairingCode}</div>`;
    }

    html += `</div></body></html>`;
    res.send(html);
});

// مسار طلب كود الـ 8 أرقام
app.get('/pair', async (req, res) => {
    const phoneNumber = (req.query.number || '').replace(/[^0-9]/g, '');
    if (!phoneNumber || phoneNumber.length < 10) {
        botStatus = '❌ يرجى إدخال رقم هاتف صحيح مع رمز الدولة.';
        return res.redirect('/');
    }

    try {
        if (!sock.authState.creds.registered) {
            botStatus = '⏳ جاري توليد رمز الاقتران لـ ' + phoneNumber + '...';
            await delay(1500);
            const code = await sock.requestPairingCode(phoneNumber);
            pairingCode = code?.match(/.{1,4}/g)?.join('-') || code;
            botStatus = '✅ تم توليد الرمز بنجاح! أدخله في هاتفك الآن.';
        } else {
            botStatus = '✅ البوت مرتبط بالفعل!';
        }
    } catch (err) {
        botStatus = '⚠️ حدث خطأ أثناء طلب الرمز، أعد المحاولة بعد ثوانٍ.';
    }
    res.redirect('/');
});

async function startZenonBot() {
    const { state, saveCreds } = await useMultiFileAuthState('zenon_session');
    sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['Ubuntu', 'Chrome', '20.0.04']
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'close') {
            isConnected = false;
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
            botStatus = '⚠️ انقطع الاتصال، جاري إعادة المحاولة...';
            if (statusCode === DisconnectReason.loggedOut) {
                fs.rmSync('zenon_session', { recursive: true, force: true });
                pairingCode = '';
                botStatus = 'تم تسجيل الخروج. أدخل رقم الهاتف للربط من جديد.';
            }
            if (shouldReconnect) startZenonBot();
        } else if (connection === 'open') {
            isConnected = true;
            pairingCode = '';
            botStatus = '✅ Zenon Bot متصل ويعمل الآن بنجاح!';
        }
    });

    // الترحيب بالأعضاء الجدد
    sock.ev.on('group-participants.update', async (anu) => {
        const settings = getSettings(anu.id);
        if (!settings.welcome) return;

        if (anu.action === 'add') {
            for (let num of anu.participants) {
                await sock.sendMessage(anu.id, {
                    text: `👋 أهلاً بك @${num.split('@')[0]} في الجروب!\nالتزم بالقوانين واكتب *.اوامر* لعرض قائمة البوت.`,
                    mentions: [num]
                });
            }
        }
    });

    // معالجة الرسائل والأوامر
    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;

        const from = msg.key.remoteJid;
        const isGroup = from.endsWith('@g.us');
        if (!isGroup) return;

        const sender = msg.key.participant || msg.key.remoteJid;
        const settings = getSettings(from);
        const msgType = Object.keys(msg.message)[0];
        const text = msg.message.conversation || 
                     msg.message.extendedTextMessage?.text || 
                     msg.message.imageMessage?.caption || '';

        // جلب بيانات الجروب للتحقق من المشرفين
        const groupMetadata = await sock.groupMetadata(from);
        const participants = groupMetadata.participants;
        const groupAdmins = participants.filter(p => p.admin !== null).map(p => p.id);
        const isSenderAdmin = groupAdmins.includes(sender);
        const botId = sock.user.id.split(':')[0] + '@s.whatsapp.net';
        const isBotAdmin = groupAdmins.includes(botId);

        // ==========================================
        // 🛡️ أنظمة الحماية التلقائية (تعمل على غير المشرفين)
        // ==========================================
        if (!isSenderAdmin && isBotAdmin) {
            // 1. حذف جهات الاتصال (Contact / Contacts Array)
            if (settings.antiContact && (msgType === 'contactMessage' || msgType === 'contactsArrayMessage')) {
                await sock.sendMessage(from, { delete: msg.key });
                await sock.sendMessage(from, { 
                    text: `🚫 يمنع إرسال جهات الاتصال في هذا الجروب يا @${sender.split('@')[0]}!`,
                    mentions: [sender]
                });
                return;
            }

            // 2. حذف الروابط
            if (settings.antiLink && (text.includes('chat.whatsapp.com/') || text.includes('http://') || text.includes('https://'))) {
                await sock.sendMessage(from, { delete: msg.key });
                await sock.sendMessage(from, { 
                    text: `⚠️ ممنوع إرسال الروابط هنا يا @${sender.split('@')[0]}!`,
                    mentions: [sender]
                });
                return;
            }
        }

        // ==========================================
        // 📋 قائمة الأوامر
        // ==========================================
        if (text === '.اوامر' || text === '.منيو') {
            const menu = `╭───「 🤖 *Zenon Bot* 」───╮
│ 🛡️ *أوامر الإشراف (للمشرفين):*
│ • *.طرد* (بالرد على العضو)
│ • *.ترقية* (بالرد لرفعه مشرف)
│ • *.تنزيل* (بالرد لسحب الإشراف)
│ • *.حذف* (بالرد لحذف أي رسالة)
│ • *.منشن* (تنبيه جميع الأعضاء)
│ • *.مخفي* [نص] (منشن مخفي للكل)
│ • *.قفل* / *.فتح* (إعدادات الجروب)
│ • *.رابط* (جلب رابط الجروب)
│
│ ⚙️ *إعدادات الحماية (للمشرفين):*
│ • *.حماية_الجهات* (تشغيل/إيقاف حذف جهات الاتصال)
│ • *.حماية_الروابط* (تشغيل/إيقاف حذف الروابط)
│
│ 🎮 *الألعاب والفعاليات:*
│ • *.سؤال* (سؤال ثقافي)
│ • *.نرد* (رمي النرد)
│ • *.تحدي* (تحدي عشوائي)
│ • *.نسبة* [شيء] (قياس النسبة)
╰──────────────────────╯`;
            await sock.sendMessage(from, { text: menu });
        }

        // ==========================================
        // 👮 أوامر المشرفين فقط
        // ==========================================
        const adminCommands = ['.طرد', '.ترقية', '.تنزيل', '.حذف', '.منشن', '.مخفي', '.قفل', '.فتح', '.رابط', '.حماية_الجهات', '.حماية_الروابط'];
        const command = text.split(' ')[0];

        if (adminCommands.includes(command)) {
            if (!isSenderAdmin) {
                return sock.sendMessage(from, { text: '❌ هذا الأمر مخصص لمشرفي الجروب فقط.' });
            }
            if (!isBotAdmin && command !== '.منشن' && command !== '.مخفي') {
                return sock.sendMessage(from, { text: '⚠️ يرجى رفع البوت *مشرف (Admin)* أولاً ليتمكن من تنفيذ هذا الأمر.' });
            }

            const quotedUser = msg.message.extendedTextMessage?.contextInfo?.participant;

            if (command === '.طرد') {
                if (!quotedUser) return sock.sendMessage(from, { text: '⚠️ قم بالرد على رسالة الشخص المراد طرده.' });
                await sock.groupParticipantsUpdate(from, [quotedUser], 'remove');
                await sock.sendMessage(from, { text: '✅ تم طرد العضو من الجروب.' });
            }

            if (command === '.ترقية') {
                if (!quotedUser) return sock.sendMessage(from, { text: '⚠️ قم بالرد على رسالة الشخص المراد ترقيته.' });
                await sock.groupParticipantsUpdate(from, [quotedUser], 'promote');
                await sock.sendMessage(from, { text: '⭐ تم ترقية العضو إلى مشرف.' });
            }

            if (command === '.تنزيل') {
                if (!quotedUser) return sock.sendMessage(from, { text: '⚠️ قم بالرد على رسالة المشرف المراد تنزيله.' });
                await sock.groupParticipantsUpdate(from, [quotedUser], 'demote');
                await sock.sendMessage(from, { text: '📉 تم سحب الإشراف من العضو.' });
            }

            if (command === '.حذف') {
                const stanzaId = msg.message.extendedTextMessage?.contextInfo?.stanzaId;
                if (!stanzaId) return sock.sendMessage(from, { text: '⚠️ قم بالرد على الرسالة التي تريد حذفها.' });
                await sock.sendMessage(from, {
                    delete: { remoteJid: from, fromMe: false, id: stanzaId, participant: quotedUser }
                });
            }

            if (command === '.منشن') {
                const allMembers = participants.map(p => p.id);
                let mentionText = '📢 *تنبيه جماعي من الإدارة:*\n\n';
                allMembers.forEach(m => { mentionText += `@${m.split('@')[0]}\n`; });
                await sock.sendMessage(from, { text: mentionText, mentions: allMembers });
            }

            if (command === '.مخفي') {
                const allMembers = participants.map(p => p.id);
                const customMsg = text.slice(6).trim() || 'تنبيه هام للجميع!';
                await sock.sendMessage(from, { text: customMsg, mentions: allMembers });
            }

            if (command === '.قفل') {
                await sock.groupSettingUpdate(from, 'announcement');
                await sock.sendMessage(from, { text: '🔒 تم قفل الجروب (للمشرفين فقط).' });
            }
            if (command === '.فتح') {
                await sock.groupSettingUpdate(from, 'not_announcement');
                await sock.sendMessage(from, { text: '🔓 تم فتح الجروب للجميع.' });
            }

            if (command === '.رابط') {
                const code = await sock.groupInviteCode(from);
                await sock.sendMessage(from, { text: `🔗 رابط الجروب:\nhttps://chat.whatsapp.com/${code}` });
            }

            if (command === '.حماية_الجهات') {
                settings.antiContact = !settings.antiContact;
                await sock.sendMessage(from, { 
                    text: `🛡️ نظام حذف جهات الاتصال الآن: *${settings.antiContact ? 'مُفعل ✅' : 'مُعطل ❌'}*` 
                });
            }

            if (command === '.حماية_الروابط') {
                settings.antiLink = !settings.antiLink;
                await sock.sendMessage(from, { 
                    text: `🛡️ نظام منع الروابط الآن: *${settings.antiLink ? 'مُفعل ✅' : 'مُعطل ❌'}*` 
                });
            }
        }

        // ==========================================
        // 🎮 أوامر الألعاب والفعاليات (للجميع)
        // ==========================================
        if (command === '.سؤال') {
            const questions = [
                'ما هي أكبر دولة عربية من حيث المساحة؟',
                'كم عدد قلوب الأخطبوط؟',
                'ما هو الكوكب الملقب بالكوكب الأحمر؟',
                'في أي عام وقعت غزوة بدر؟',
                'ما هي العملة الرسمية لليابان؟'
            ];
            const q = questions[Math.floor(Math.random() * questions.length)];
            await sock.sendMessage(from, { text: `🎯 *سؤال Zenon السريع:*\n\n${q}` });
        }

        if (command === '.نرد') {
            const dice = Math.floor(Math.random() * 6) + 1;
            await sock.sendMessage(from, { text: `🎲 رميت النرد وحصلت على الرقم: *${dice}*` });
        }

        if (command === '.تحدي') {
            const dares = [
                'اكتب جملة "أنا أسطورة الجروب" 5 مرات متتالية!',
                'أرسل آخر صورة قمت بحفظها في هاتفك.',
                'اعترف بأكثر موقف محرج حدث لك هذا الشهر.',
                'غير صورة حسابك لمدة ساعة لصورة مضحكة.'
            ];
            const d = dares[Math.floor(Math.random() * dares.length)];
            await sock.sendMessage(from, { text: `🔥 *تحدي Zenon:*\n\n${d}` });
        }

        if (command === '.نسبة') {
            const subject = text.slice(6).trim() || 'الذكاء';
            const percent = Math.floor(Math.random() * 101);
            await sock.sendMessage(from, { text: `📊 نسبة *${subject}* لديك هي: *${percent}%*` });
        }
    });
}

app.listen(PORT, () => {
    console.log(`Zenon Bot Server running on port ${PORT}`);
    startZenonBot();
});
