export default {
    meta: {
        id: 'com.walkingfish.pet',
        name: '桌面寵物',
        version: '2.0',
        description:
            '8 隻不同風格的互動寵物陪伴你記帳！提供專屬寵物小屋介面、多種風格圖鑑、親密度成長與記帳即時反應。',
        author: 'The walking fish 步行魚',
        icon: 'fa-cat',
        permissions: ['storage', 'ui'],
    },

    init(context) {
        this.destroy()
        this.context = context

        const escapeHTML =
            context.utils && typeof context.utils.escapeHTML === 'function'
                ? context.utils.escapeHTML
                : str =>
                      String(str ?? '').replace(
                          /[&<>"']/g,
                          ch =>
                              ({
                                  '&': '&amp;',
                                  '<': '&lt;',
                                  '>': '&gt;',
                                  '"': '&quot;',
                                  "'": '&#39;',
                              })[ch]
                      )

        // ==================== 風格與寵物圖鑑 ====================
        const STYLES = [
            { id: 'all', label: '全部風格' },
            { id: 'kawaii', label: '日系療癒' },
            { id: 'pixel', label: '像素復古' },
            { id: 'cyber', label: '賽博機甲' },
            { id: 'guofeng', label: '水墨國風' },
            { id: 'fantasy', label: '奇幻精靈' },
            { id: 'minimal', label: '極簡幾何' },
        ]

        const PETS = [
            {
                id: 'orange_cat',
                name: '小橘',
                species: '橘貓',
                style: 'kawaii',
                styleLabel: '日系療癒',
                tagline: '經典升級版・會抖耳與伸懶腰的招財橘貓',
                accent: '#f59e0b',
                stageBg:
                    'radial-gradient(circle at 50% 62%, rgba(255,180,97,0.22), transparent 68%)',
                motion: 'walk',
                particles: ['❤️', '🐾', '🐟', '✨'],
                messages: [
                    '今天記帳了嗎？小橘幫你守著錢包喵～',
                    '呼嚕呼嚕...有好好存錢最棒了！',
                    '喵！要不要留一點預算買小魚乾？🐟',
                    '蹭蹭你～理財就是理生活喵！',
                    '每一筆紀錄都在替未來的自己加分 ✨',
                    '伸個懶腰～休息一下再繼續加油！',
                ],
                expenseMessages: [
                    '記好囉！小橘幫你記在貓掌小本本上 🐾',
                    '花錢要有節奏喵～這筆我收下了！',
                    '喵嗚～記帳完成，荷包狀況一目了然！',
                ],
                incomeMessages: [
                    '哇！有進帳喵！今晚可以加罐罐了嗎？🐟✨',
                    '太棒了！財運滾滾來喵～💰',
                    '呼嚕呼嚕！看著存款變多好開心！',
                ],
                renderSvg(uid) {
                    const gBody = `${uid}-oc-body`
                    const gBelly = `${uid}-oc-belly`
                    const gBell = `${uid}-oc-bell`
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg" aria-hidden="true">
                            <defs>
                                <linearGradient id="${gBody}" x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" stop-color="#ffc982"/>
                                    <stop offset="60%" stop-color="#ffb155"/>
                                    <stop offset="100%" stop-color="#f59636"/>
                                </linearGradient>
                                <radialGradient id="${gBelly}" cx="50%" cy="45%" r="55%">
                                    <stop offset="0%" stop-color="#fffaf3"/>
                                    <stop offset="100%" stop-color="#ffebd2"/>
                                </radialGradient>
                                <radialGradient id="${gBell}" cx="35%" cy="30%" r="70%">
                                    <stop offset="0%" stop-color="#fff099"/>
                                    <stop offset="60%" stop-color="#ffd32a"/>
                                    <stop offset="100%" stop-color="#d49b00"/>
                                </radialGradient>
                            </defs>
                            <ellipse class="jpet-shadow" cx="60" cy="110" rx="31" ry="6" fill="rgba(0,0,0,0.14)"/>
                            <g class="jpet-root">
                                <!-- Tail -->
                                <g class="jpet-tail" style="transform-origin: 84px 86px;">
                                    <path d="M 84 86 Q 114 85 111 53 Q 108 33 96 36 Q 87 39 89 55 Q 91 70 82 76 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 103 45 Q 107 48 110 46" stroke="#d97724" stroke-width="2.6" stroke-linecap="round" fill="none"/>
                                    <path d="M 99 58 Q 104 61 108 59" stroke="#d97724" stroke-width="2.6" stroke-linecap="round" fill="none"/>
                                    <path d="M 94 71 Q 99 74 103 72" stroke="#d97724" stroke-width="2.6" stroke-linecap="round" fill="none"/>
                                </g>
                                <!-- Back Legs -->
                                <g class="jpet-leg jpet-leg-bl" style="transform-origin: 35px 84px;">
                                    <path d="M 27 81 Q 17 104 32 105 A 6 5 0 0 0 46 104 Q 43 84 46 81 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                    <ellipse cx="36" cy="100" rx="4.5" ry="3" fill="#ffb8c0" opacity="0.7"/>
                                </g>
                                <g class="jpet-leg jpet-leg-br" style="transform-origin: 85px 84px;">
                                    <path d="M 93 81 Q 103 104 88 105 A 6 5 0 0 1 74 104 Q 77 84 74 81 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                    <ellipse cx="84" cy="100" rx="4.5" ry="3" fill="#ffb8c0" opacity="0.7"/>
                                </g>
                                <!-- Body -->
                                <g class="jpet-body">
                                    <path d="M 35 56 Q 17 85 43 103 L 77 103 Q 103 85 85 56 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 45 67 Q 60 52 75 67 Q 81 95 60 99 Q 39 95 45 67 Z" fill="url(#${gBelly})"/>
                                    <!-- Tabby stripes -->
                                    <path d="M 29 67 Q 37 67 40 72" stroke="#d97724" stroke-width="2.8" stroke-linecap="round" fill="none"/>
                                    <path d="M 25 80 Q 34 80 37 85" stroke="#d97724" stroke-width="2.8" stroke-linecap="round" fill="none"/>
                                    <path d="M 91 67 Q 83 67 80 72" stroke="#d97724" stroke-width="2.8" stroke-linecap="round" fill="none"/>
                                    <path d="M 95 80 Q 86 80 83 85" stroke="#d97724" stroke-width="2.8" stroke-linecap="round" fill="none"/>
                                </g>
                                <!-- Front Legs -->
                                <g class="jpet-leg jpet-leg-fl" style="transform-origin: 50px 78px;">
                                    <path d="M 43 76 L 43 103 A 7 6.5 0 0 0 57 103 L 57 76 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 44 99 Q 50 105 56 99 L 56 103 A 6 5 0 0 1 44 103 Z" fill="#fff6ec"/>
                                    <line x1="48" y1="100" x2="48" y2="105" stroke="#d97724" stroke-width="1.6" stroke-linecap="round"/>
                                    <line x1="52" y1="100" x2="52" y2="105" stroke="#d97724" stroke-width="1.6" stroke-linecap="round"/>
                                </g>
                                <g class="jpet-leg jpet-leg-fr" style="transform-origin: 70px 78px;">
                                    <path d="M 63 76 L 63 103 A 7 6.5 0 0 0 77 103 L 77 76 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 64 99 Q 70 105 76 99 L 76 103 A 6 5 0 0 1 64 103 Z" fill="#fff6ec"/>
                                    <line x1="68" y1="100" x2="68" y2="105" stroke="#d97724" stroke-width="1.6" stroke-linecap="round"/>
                                    <line x1="72" y1="100" x2="72" y2="105" stroke="#d97724" stroke-width="1.6" stroke-linecap="round"/>
                                </g>
                                <!-- Collar & Bell -->
                                <g class="jpet-collar">
                                    <path d="M 37 59 Q 60 72 83 59" stroke="#e84355" stroke-width="5.5" stroke-linecap="round" fill="none"/>
                                    <circle cx="60" cy="67" r="6.8" fill="url(#${gBell})" stroke="#b88400" stroke-width="1.4"/>
                                    <line x1="55.5" y1="67" x2="64.5" y2="67" stroke="#b88400" stroke-width="1.6" stroke-linecap="round"/>
                                    <circle cx="60" cy="69" r="1.4" fill="#b88400"/>
                                    <circle cx="57.5" cy="64.5" r="1.4" fill="#ffffff" opacity="0.8"/>
                                </g>
                                <!-- Head -->
                                <g class="jpet-head" style="transform-origin: 60px 48px;">
                                    <g class="jpet-ear-left" style="transform-origin: 34px 30px;">
                                        <path d="M 22 38 Q 13 7 36 13 Q 45 23 48 34 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                        <path d="M 26 33 Q 22 18 35 20 Q 40 26 42 32 Z" fill="#ffb6c1"/>
                                    </g>
                                    <g class="jpet-ear-right" style="transform-origin: 86px 30px;">
                                        <path d="M 98 38 Q 107 7 84 13 Q 75 23 72 34 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2" stroke-linejoin="round"/>
                                        <path d="M 94 33 Q 98 18 85 20 Q 80 26 78 32 Z" fill="#ffb6c1"/>
                                    </g>
                                    <path d="M 17 48 Q 17 19 60 20 Q 103 19 103 48 Q 103 75 60 75 Q 17 75 17 48 Z" fill="url(#${gBody})" stroke="#d97724" stroke-width="2"/>
                                    <!-- Forehead M-stripes -->
                                    <path d="M 60 21 L 60 31" stroke="#d97724" stroke-width="3" stroke-linecap="round"/>
                                    <path d="M 51 23 Q 53 28 52 31" stroke="#d97724" stroke-width="2.6" stroke-linecap="round" fill="none"/>
                                    <path d="M 69 23 Q 67 28 68 31" stroke="#d97724" stroke-width="2.6" stroke-linecap="round" fill="none"/>
                                    <!-- Muzzle -->
                                    <ellipse cx="60" cy="54.5" rx="18" ry="11.5" fill="url(#${gBelly})"/>
                                    <!-- Eyes: Normal -->
                                    <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 60px 46px;">
                                        <circle cx="40" cy="46" r="6.8" fill="#2d2a2e"/>
                                        <circle cx="80" cy="46" r="6.8" fill="#2d2a2e"/>
                                        <circle cx="37.5" cy="43.5" r="2.5" fill="#ffffff"/>
                                        <circle cx="77.5" cy="43.5" r="2.5" fill="#ffffff"/>
                                        <circle cx="42.2" cy="48.5" r="1.2" fill="#ffffff"/>
                                        <circle cx="82.2" cy="48.5" r="1.2" fill="#ffffff"/>
                                    </g>
                                    <!-- Eyes: Happy -->
                                    <g class="jpet-eyes-happy">
                                        <path d="M 33 48 Q 40 39 47 48" fill="none" stroke="#2d2a2e" stroke-width="3" stroke-linecap="round"/>
                                        <path d="M 73 48 Q 80 39 87 48" fill="none" stroke="#2d2a2e" stroke-width="3" stroke-linecap="round"/>
                                    </g>
                                    <!-- Eyes: Scruffed -->
                                    <g class="jpet-eyes-scruffed">
                                        <circle cx="40" cy="46" r="8" fill="#ffffff" stroke="#2d2a2e" stroke-width="2"/>
                                        <circle cx="80" cy="46" r="8" fill="#ffffff" stroke="#2d2a2e" stroke-width="2"/>
                                        <circle cx="40" cy="46" r="3" fill="#2d2a2e"/>
                                        <circle cx="80" cy="46" r="3" fill="#2d2a2e"/>
                                    </g>
                                    <!-- Eyes: Sleeping -->
                                    <g class="jpet-eyes-sleep">
                                        <path d="M 33 46 Q 40 52 47 46" fill="none" stroke="#2d2a2e" stroke-width="2.6" stroke-linecap="round"/>
                                        <path d="M 73 46 Q 80 52 87 46" fill="none" stroke="#2d2a2e" stroke-width="2.6" stroke-linecap="round"/>
                                    </g>
                                    <!-- Nose & Mouth -->
                                    <path d="M 57 51.5 Q 60 50.5 63 51.5 L 60 54.8 Z" fill="#ff7675"/>
                                    <path d="M 54.5 56.5 Q 57.5 60 60 56.5 Q 62.5 60 65.5 56.5" fill="none" stroke="#2d2a2e" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>
                                    <!-- Whiskers -->
                                    <g stroke="#fff9f0" stroke-width="1.8" stroke-linecap="round" opacity="0.92">
                                        <line x1="27" y1="50" x2="8" y2="46"/>
                                        <line x1="27" y1="53.5" x2="7" y2="53.5"/>
                                        <line x1="27" y1="57" x2="9" y2="61"/>
                                        <line x1="93" y1="50" x2="112" y2="46"/>
                                        <line x1="93" y1="53.5" x2="113" y2="53.5"/>
                                        <line x1="93" y1="57" x2="111" y2="61"/>
                                    </g>
                                    <!-- Blush -->
                                    <ellipse cx="31" cy="56" rx="6.5" ry="3.4" fill="#ff7675" opacity="0.45"/>
                                    <ellipse cx="89" cy="56" rx="6.5" ry="3.4" fill="#ff7675" opacity="0.45"/>
                                </g>
                            </g>
                            <text class="jpet-zzz" x="88" y="22" font-size="14" font-weight="700" fill="#d97724">Zzz</text>
                        </svg>
                    `
                },
            },
            {
                id: 'shiba_inu',
                name: '阿柴',
                species: '柴犬',
                style: 'kawaii',
                styleLabel: '日系療癒',
                tagline: '戴著唐草領巾、元氣滿滿的忠誠理財柴犬',
                accent: '#d97706',
                stageBg:
                    'radial-gradient(circle at 50% 62%, rgba(232,168,92,0.22), transparent 68%)',
                motion: 'walk',
                particles: ['🦴', '💛', '✨', '🐾'],
                messages: [
                    '汪！今天也要元氣滿滿地記帳喔！',
                    '阿柴一直都在這裡等你回來記帳 💛',
                    '有好好看預算嗎？我用豆眉盯著你喔！',
                    '搖尾巴～理財就像散步，每天走一點就會到！',
                    '汪嗚～摸摸頭就能補充今日能量！',
                    '存下來的每一塊錢，阿柴都替你驕傲 🦴',
                ],
                expenseMessages: [
                    '汪！記下來了，阿柴幫你看好每一筆花費！',
                    '收支透明最安心，好棒的習慣！',
                    '記帳成功！順便檢查一下餘額吧汪～',
                ],
                incomeMessages: [
                    '汪汪汪！進帳大吉，旋轉跳躍超開心！🦴✨',
                    '太厲害了！阿柴搖尾巴幫你慶祝！',
                    '荷包變胖囉！繼續保持這個節奏！',
                ],
                renderSvg(uid) {
                    const gFur = `${uid}-sb-fur`
                    const gCream = `${uid}-sb-cream`
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg" aria-hidden="true">
                            <defs>
                                <linearGradient id="${gFur}" x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" stop-color="#f0b66b"/>
                                    <stop offset="100%" stop-color="#d4883a"/>
                                </linearGradient>
                                <linearGradient id="${gCream}" x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" stop-color="#fffdf8"/>
                                    <stop offset="100%" stop-color="#f9ebd6"/>
                                </linearGradient>
                            </defs>
                            <ellipse class="jpet-shadow" cx="60" cy="110" rx="31" ry="6" fill="rgba(0,0,0,0.14)"/>
                            <g class="jpet-root">
                                <!-- Curly Tail -->
                                <g class="jpet-tail" style="transform-origin: 86px 80px;">
                                    <path d="M 85 82 Q 112 75 108 55 Q 104 42 93 47 Q 85 52 93 62 Q 99 67 92 72" fill="url(#${gFur})" stroke="#a66224" stroke-width="2" stroke-linecap="round"/>
                                    <circle cx="96" cy="56" r="5" fill="url(#${gCream})"/>
                                </g>
                                <!-- Back Legs -->
                                <g class="jpet-leg jpet-leg-bl" style="transform-origin: 35px 86px;">
                                    <path d="M 27 83 Q 20 104 34 105 L 45 104 Q 44 85 45 83 Z" fill="url(#${gFur})" stroke="#a66224" stroke-width="2"/>
                                    <ellipse cx="36" cy="103" rx="6" ry="3.5" fill="url(#${gCream})"/>
                                </g>
                                <g class="jpet-leg jpet-leg-br" style="transform-origin: 85px 86px;">
                                    <path d="M 93 83 Q 100 104 86 105 L 75 104 Q 76 85 75 83 Z" fill="url(#${gFur})" stroke="#a66224" stroke-width="2"/>
                                    <ellipse cx="84" cy="103" rx="6" ry="3.5" fill="url(#${gCream})"/>
                                </g>
                                <!-- Body -->
                                <g class="jpet-body">
                                    <path d="M 34 58 Q 18 86 43 104 L 77 104 Q 102 86 86 58 Z" fill="url(#${gFur})" stroke="#a66224" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 43 66 Q 60 56 77 66 Q 82 95 60 100 Q 38 95 43 66 Z" fill="url(#${gCream})"/>
                                </g>
                                <!-- Front Legs -->
                                <g class="jpet-leg jpet-leg-fl" style="transform-origin: 50px 80px;">
                                    <path d="M 44 78 L 44 103 A 6 5.5 0 0 0 56 103 L 56 78 Z" fill="url(#${gCream})" stroke="#a66224" stroke-width="2"/>
                                </g>
                                <g class="jpet-leg jpet-leg-fr" style="transform-origin: 70px 80px;">
                                    <path d="M 64 78 L 64 103 A 6 5.5 0 0 0 76 103 L 76 78 Z" fill="url(#${gCream})" stroke="#a66224" stroke-width="2"/>
                                </g>
                                <!-- Karakusa Bandana -->
                                <g class="jpet-collar">
                                    <path d="M 35 61 Q 60 72 85 61 L 78 73 L 60 82 L 42 73 Z" fill="#2a9d8f" stroke="#1b6b62" stroke-width="1.8" stroke-linejoin="round"/>
                                    <circle cx="52" cy="70" r="2.2" fill="none" stroke="#e9f5f3" stroke-width="1.3"/>
                                    <circle cx="68" cy="70" r="2.2" fill="none" stroke="#e9f5f3" stroke-width="1.3"/>
                                    <circle cx="60" cy="75" r="2.4" fill="none" stroke="#e9f5f3" stroke-width="1.3"/>
                                </g>
                                <!-- Head -->
                                <g class="jpet-head" style="transform-origin: 60px 46px;">
                                    <g class="jpet-ear-left" style="transform-origin: 33px 28px;">
                                        <path d="M 21 38 L 24 11 L 45 25 Z" fill="url(#${gFur})" stroke="#a66224" stroke-width="2" stroke-linejoin="round"/>
                                        <path d="M 25 33 L 27 17 L 40 26 Z" fill="#f7d5b5"/>
                                    </g>
                                    <g class="jpet-ear-right" style="transform-origin: 87px 28px;">
                                        <path d="M 99 38 L 96 11 L 75 25 Z" fill="url(#${gFur})" stroke="#a66224" stroke-width="2" stroke-linejoin="round"/>
                                        <path d="M 95 33 L 93 17 L 80 26 Z" fill="#f7d5b5"/>
                                    </g>
                                    <!-- Plump Shiba Face -->
                                    <path d="M 16 49 Q 15 21 60 21 Q 105 21 104 49 Q 103 73 60 74 Q 17 73 16 49 Z" fill="url(#${gFur})" stroke="#a66224" stroke-width="2"/>
                                    <!-- Cream lower cheeks & muzzle mask -->
                                    <path d="M 20 53 Q 33 44 48 50 Q 60 44 72 50 Q 87 44 100 53 Q 99 72 60 73 Q 21 72 20 53 Z" fill="url(#${gCream})"/>
                                    <!-- Signature Shiba eyebrows -->
                                    <ellipse cx="44" cy="34" rx="5.2" ry="3.2" fill="url(#${gCream})" transform="rotate(-10 44 34)"/>
                                    <ellipse cx="76" cy="34" rx="5.2" ry="3.2" fill="url(#${gCream})" transform="rotate(10 76 34)"/>
                                    <!-- Eyes -->
                                    <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 60px 45px;">
                                        <circle cx="42" cy="45" r="5.2" fill="#2b2118"/>
                                        <circle cx="78" cy="45" r="5.2" fill="#2b2118"/>
                                        <circle cx="40.3" cy="43.3" r="1.9" fill="#ffffff"/>
                                        <circle cx="76.3" cy="43.3" r="1.9" fill="#ffffff"/>
                                    </g>
                                    <g class="jpet-eyes-happy">
                                        <path d="M 35 46 Q 42 39 49 46" fill="none" stroke="#2b2118" stroke-width="2.8" stroke-linecap="round"/>
                                        <path d="M 71 46 Q 78 39 85 46" fill="none" stroke="#2b2118" stroke-width="2.8" stroke-linecap="round"/>
                                        <path d="M 55 59 Q 60 69 65 59 Z" fill="#ff7b89" stroke="#2b2118" stroke-width="1.4"/>
                                    </g>
                                    <g class="jpet-eyes-scruffed">
                                        <circle cx="42" cy="45" r="6.8" fill="#ffffff" stroke="#2b2118" stroke-width="2"/>
                                        <circle cx="78" cy="45" r="6.8" fill="#ffffff" stroke="#2b2118" stroke-width="2"/>
                                        <circle cx="42" cy="45" r="2.5" fill="#2b2118"/>
                                        <circle cx="78" cy="45" r="2.5" fill="#2b2118"/>
                                    </g>
                                    <g class="jpet-eyes-sleep">
                                        <path d="M 36 45 Q 42 50 48 45" fill="none" stroke="#2b2118" stroke-width="2.4" stroke-linecap="round"/>
                                        <path d="M 72 45 Q 78 50 84 45" fill="none" stroke="#2b2118" stroke-width="2.4" stroke-linecap="round"/>
                                    </g>
                                    <!-- Nose & Smile -->
                                    <ellipse cx="60" cy="52" rx="4.5" ry="3.2" fill="#2b2118"/>
                                    <path d="M 53 58 Q 56.5 61.5 60 57.5 Q 63.5 61.5 67 58" fill="none" stroke="#2b2118" stroke-width="2" stroke-linecap="round"/>
                                    <ellipse cx="30" cy="54" rx="5.5" ry="3" fill="#ff8a80" opacity="0.4"/>
                                    <ellipse cx="90" cy="54" rx="5.5" ry="3" fill="#ff8a80" opacity="0.4"/>
                                </g>
                            </g>
                            <text class="jpet-zzz" x="89" y="21" font-size="14" font-weight="700" fill="#a66224">Zzz</text>
                        </svg>
                    `
                },
            },
            {
                id: 'pixel_slime',
                name: '點點',
                species: '像素史萊姆',
                style: 'pixel',
                styleLabel: '像素復古',
                tagline: '8-bit RPG 經典手感・戴著金冠的彈跳史萊姆',
                accent: '#06b6d4',
                stageBg:
                    'radial-gradient(circle at 50% 65%, rgba(56,217,245,0.22), transparent 68%)',
                motion: 'hop',
                particles: ['🪙', '💎', '⬆️', '✨'],
                messages: [
                    '噗呦！發現一筆新的冒險花費紀錄！',
                    'HP 滿滿、存款也要滿滿！LEVEL UP ⬆️',
                    '8-bit 史萊姆發動了「省錢防禦」技能！',
                    '噗滋噗滋～今天也是認真記帳的勇者！',
                    '叮咚！獲得【理財經驗值 +10】🪙',
                    '戴著皇冠的點點替你守護金庫 💎',
                ],
                expenseMessages: [
                    '勇者消耗了金幣！已登錄至冒險日誌 🪙',
                    '噗呦！金幣變動紀錄完畢！',
                    '記帳技能熟練度 +1！',
                ],
                incomeMessages: [
                    '獲得寶箱金幣！金庫容量大幅上升 💎⬆️',
                    '叮叮叮！財富值暴擊增加！',
                    '勇者收穫滿滿，點點開心彈跳！',
                ],
                renderSvg() {
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg jpet-pixel-svg" shape-rendering="crispEdges" aria-hidden="true">
                            <rect class="jpet-shadow" x="24" y="104" width="72" height="8" fill="rgba(0,0,0,0.16)"/>
                            <g class="jpet-root">
                                <!-- Golden Pixel Crown -->
                                <g class="jpet-tail" style="transform-origin: 60px 26px;">
                                    <rect x="42" y="14" width="6" height="12" fill="#ffd43b"/>
                                    <rect x="57" y="10" width="6" height="16" fill="#ffd43b"/>
                                    <rect x="72" y="14" width="6" height="12" fill="#ffd43b"/>
                                    <rect x="42" y="20" width="36" height="10" fill="#fcc419"/>
                                    <rect x="48" y="24" width="6" height="4" fill="#ff6b6b"/>
                                    <rect x="66" y="24" width="6" height="4" fill="#339af0"/>
                                    <rect x="42" y="28" width="36" height="3" fill="#d97706"/>
                                </g>
                                <!-- Outline -->
                                <rect x="42" y="31" width="36" height="6" fill="#164e63"/>
                                <rect x="30" y="37" width="12" height="6" fill="#164e63"/>
                                <rect x="78" y="37" width="12" height="6" fill="#164e63"/>
                                <rect x="24" y="43" width="6" height="12" fill="#164e63"/>
                                <rect x="90" y="43" width="6" height="12" fill="#164e63"/>
                                <rect x="18" y="55" width="6" height="36" fill="#164e63"/>
                                <rect x="96" y="55" width="6" height="36" fill="#164e63"/>
                                <rect x="24" y="91" width="6" height="6" fill="#164e63"/>
                                <rect x="90" y="91" width="6" height="6" fill="#164e63"/>
                                <rect x="30" y="97" width="60" height="6" fill="#164e63"/>
                                <!-- Main Aqua Body -->
                                <rect x="42" y="37" width="36" height="6" fill="#38d9f5"/>
                                <rect x="30" y="43" width="60" height="12" fill="#38d9f5"/>
                                <rect x="24" y="55" width="72" height="36" fill="#22c7e8"/>
                                <rect x="30" y="91" width="60" height="6" fill="#0ea5c6"/>
                                <!-- Pixel Shading & Highlights -->
                                <rect x="36" y="43" width="18" height="6" fill="#a5f3fc"/>
                                <rect x="30" y="49" width="12" height="6" fill="#cffafe"/>
                                <rect x="30" y="55" width="6" height="6" fill="#ffffff"/>
                                <rect x="24" y="85" width="72" height="6" fill="#0ea5c6"/>
                                <rect x="84" y="55" width="12" height="30" fill="#14b8d8"/>
                                <!-- Blush -->
                                <rect x="30" y="73" width="10" height="6" fill="#ff8fab"/>
                                <rect x="80" y="73" width="10" height="6" fill="#ff8fab"/>
                                <!-- Eyes: Normal -->
                                <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 60px 67px;">
                                    <rect x="40" y="61" width="8" height="12" fill="#0f172a"/>
                                    <rect x="72" y="61" width="8" height="12" fill="#0f172a"/>
                                    <rect x="40" y="61" width="4" height="4" fill="#ffffff"/>
                                    <rect x="72" y="61" width="4" height="4" fill="#ffffff"/>
                                </g>
                                <!-- Eyes: Happy -->
                                <g class="jpet-eyes-happy">
                                    <rect x="38" y="65" width="4" height="4" fill="#0f172a"/>
                                    <rect x="42" y="61" width="4" height="4" fill="#0f172a"/>
                                    <rect x="46" y="65" width="4" height="4" fill="#0f172a"/>
                                    <rect x="70" y="65" width="4" height="4" fill="#0f172a"/>
                                    <rect x="74" y="61" width="4" height="4" fill="#0f172a"/>
                                    <rect x="78" y="65" width="4" height="4" fill="#0f172a"/>
                                </g>
                                <!-- Eyes: Scruffed -->
                                <g class="jpet-eyes-scruffed">
                                    <rect x="38" y="59" width="12" height="14" fill="#ffffff"/>
                                    <rect x="70" y="59" width="12" height="14" fill="#ffffff"/>
                                    <rect x="42" y="64" width="4" height="4" fill="#0f172a"/>
                                    <rect x="74" y="64" width="4" height="4" fill="#0f172a"/>
                                </g>
                                <!-- Eyes: Sleeping -->
                                <g class="jpet-eyes-sleep">
                                    <rect x="38" y="67" width="12" height="4" fill="#0f172a"/>
                                    <rect x="70" y="67" width="12" height="4" fill="#0f172a"/>
                                </g>
                                <!-- Mouth -->
                                <rect x="54" y="75" width="12" height="4" fill="#0f172a"/>
                                <rect x="50" y="73" width="4" height="2" fill="#0f172a"/>
                                <rect x="66" y="73" width="4" height="2" fill="#0f172a"/>
                            </g>
                            <text class="jpet-zzz" x="88" y="22" font-size="13" font-weight="700" font-family="monospace" fill="#0891b2">ZZZ</text>
                        </svg>
                    `
                },
            },
            {
                id: 'pixel_dino',
                name: '比特龍',
                species: '像素小恐龍',
                style: 'pixel',
                styleLabel: '像素復古',
                tagline: '掌機電子雞風格・愛吃肉也愛存錢的翠綠小恐龍',
                accent: '#10b981',
                stageBg:
                    'radial-gradient(circle at 50% 62%, rgba(52,199,123,0.22), transparent 68%)',
                motion: 'hop',
                particles: ['⭐', '🍖', '⚡', '💚'],
                messages: [
                    '嘎嗚！斷網也能安心離線記帳喔！',
                    '比特龍揮舞小短手幫你加油！⭐',
                    '電子雞模式啟動：今日記帳任務達成中！',
                    '喀滋喀滋～幫你咬掉不必要的衝動消費 🍖',
                    '像素世界裡的理財大師就是你！',
                    '蹦蹦跳跳！保持連續記帳紀錄吧！',
                ],
                expenseMessages: [
                    '嘎嗚！這筆消費已寫入卡帶記憶體！',
                    '小短手記帳完成！繼續守住預算防線！',
                    'BEEP! 支出紀錄同步存檔完畢 ⭐',
                ],
                incomeMessages: [
                    '超級大餐等級的進帳！嘎嗚！！🍖✨',
                    '金幣音效響起！DING-DING-DING!',
                    '比特龍進化能量大增！太神啦！',
                ],
                renderSvg() {
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg jpet-pixel-svg" shape-rendering="crispEdges" aria-hidden="true">
                            <rect class="jpet-shadow" x="26" y="105" width="66" height="7" fill="rgba(0,0,0,0.16)"/>
                            <g class="jpet-root">
                                <!-- Dorsal Spikes -->
                                <rect x="34" y="22" width="6" height="6" fill="#a3e635"/>
                                <rect x="28" y="34" width="6" height="6" fill="#a3e635"/>
                                <rect x="22" y="52" width="6" height="6" fill="#a3e635"/>
                                <rect x="16" y="64" width="6" height="6" fill="#a3e635"/>
                                <!-- Tail -->
                                <g class="jpet-tail" style="transform-origin: 34px 76px;">
                                    <rect x="10" y="68" width="12" height="12" fill="#166534"/>
                                    <rect x="16" y="70" width="18" height="16" fill="#22c55e"/>
                                    <rect x="22" y="76" width="12" height="10" fill="#16a34a"/>
                                </g>
                                <!-- Head Outline & Fill -->
                                <rect x="40" y="16" width="46" height="6" fill="#14532d"/>
                                <rect x="34" y="22" width="6" height="30" fill="#14532d"/>
                                <rect x="86" y="22" width="6" height="24" fill="#14532d"/>
                                <rect x="40" y="22" width="46" height="30" fill="#22c55e"/>
                                <rect x="46" y="22" width="34" height="6" fill="#4ade80"/>
                                <rect x="86" y="34" width="12" height="12" fill="#22c55e"/>
                                <rect x="98" y="34" width="6" height="12" fill="#14532d"/>
                                <rect x="74" y="46" width="24" height="6" fill="#14532d"/>
                                <!-- Body -->
                                <rect x="34" y="52" width="42" height="36" fill="#22c55e"/>
                                <rect x="28" y="58" width="6" height="26" fill="#14532d"/>
                                <rect x="76" y="52" width="6" height="34" fill="#14532d"/>
                                <!-- Cream Belly -->
                                <rect x="58" y="56" width="18" height="28" fill="#fef3c7"/>
                                <rect x="64" y="62" width="12" height="4" fill="#fde68a"/>
                                <rect x="64" y="72" width="12" height="4" fill="#fde68a"/>
                                <!-- Tiny Arm -->
                                <rect x="76" y="62" width="12" height="6" fill="#16a34a"/>
                                <rect x="84" y="66" width="4" height="6" fill="#14532d"/>
                                <!-- Legs -->
                                <g class="jpet-leg jpet-leg-fl" style="transform-origin: 44px 88px;">
                                    <rect x="38" y="88" width="12" height="14" fill="#16a34a"/>
                                    <rect x="38" y="98" width="18" height="6" fill="#14532d"/>
                                </g>
                                <g class="jpet-leg jpet-leg-fr" style="transform-origin: 64px 88px;">
                                    <rect x="58" y="88" width="12" height="14" fill="#16a34a"/>
                                    <rect x="58" y="98" width="18" height="6" fill="#14532d"/>
                                </g>
                                <!-- Blush -->
                                <rect x="64" y="38" width="8" height="5" fill="#fb7185"/>
                                <!-- Eyes: Normal -->
                                <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 66px 31px;">
                                    <rect x="62" y="26" width="10" height="10" fill="#0f172a"/>
                                    <rect x="66" y="26" width="4" height="4" fill="#ffffff"/>
                                </g>
                                <!-- Eyes: Happy -->
                                <g class="jpet-eyes-happy">
                                    <rect x="60" y="30" width="4" height="4" fill="#0f172a"/>
                                    <rect x="64" y="26" width="4" height="4" fill="#0f172a"/>
                                    <rect x="68" y="30" width="4" height="4" fill="#0f172a"/>
                                </g>
                                <!-- Eyes: Scruffed -->
                                <g class="jpet-eyes-scruffed">
                                    <rect x="60" y="24" width="14" height="14" fill="#ffffff"/>
                                    <rect x="66" y="29" width="4" height="4" fill="#0f172a"/>
                                </g>
                                <!-- Eyes: Sleeping -->
                                <g class="jpet-eyes-sleep">
                                    <rect x="60" y="32" width="12" height="4" fill="#0f172a"/>
                                </g>
                            </g>
                            <text class="jpet-zzz" x="88" y="20" font-size="13" font-weight="700" font-family="monospace" fill="#15803d">ZZZ</text>
                        </svg>
                    `
                },
            },
            {
                id: 'cyber_bot',
                name: 'N3KO-09',
                species: '賽博機甲球',
                style: 'cyber',
                styleLabel: '賽博機甲',
                tagline: '懸浮霓虹貓耳無人機・完美搭配深色與賽博主題',
                accent: '#22d3ee',
                stageBg:
                    'radial-gradient(circle at 50% 58%, rgba(34,211,238,0.22), rgba(15,23,42,0.08) 65%)',
                motion: 'hover',
                particles: ['⚡', '💠', '🔋', '✨'],
                messages: [
                    '系統線上。今日財務狀態掃描中… 💠',
                    '偵測到使用者點擊：能量核心充能至 100% ⚡',
                    'N3KO-09 提醒：穩健現金流是最強護盾！',
                    '霓虹推進器待機中，隨時陪你記下一筆～',
                    '演算結果顯示：持續記帳的你超帥的 🔋',
                    'BEEP-BOOP！已自動最佳化今日好心情！',
                ],
                expenseMessages: [
                    '交易封包已寫入本機資料庫，誤差 0.00% 💠',
                    '支出數據記錄完畢，系統持續監控預算中 ⚡',
                    'LOG SAVED：每一筆消費都清清楚楚！',
                ],
                incomeMessages: [
                    '偵測到正向現金流！能源輸出突破上限 ⚡🔋',
                    '資產曲線上升！N3KO-09 啟動慶祝光效 💠',
                    '收入模組確認：財務自由進度條推進中！',
                ],
                renderSvg(uid) {
                    const gShell = `${uid}-cb-shell`
                    const gVisor = `${uid}-cb-visor`
                    const gGlow = `${uid}-cb-glow`
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg" aria-hidden="true">
                            <defs>
                                <linearGradient id="${gShell}" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stop-color="#334155"/>
                                    <stop offset="55%" stop-color="#1e293b"/>
                                    <stop offset="100%" stop-color="#0f172a"/>
                                </linearGradient>
                                <linearGradient id="${gVisor}" x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" stop-color="#090d16"/>
                                    <stop offset="100%" stop-color="#111c2d"/>
                                </linearGradient>
                                <radialGradient id="${gGlow}" cx="50%" cy="50%" r="50%">
                                    <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.85"/>
                                    <stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>
                                </radialGradient>
                            </defs>
                            <ellipse class="jpet-shadow" cx="60" cy="109" rx="26" ry="5" fill="rgba(34,211,238,0.28)"/>
                            <g class="jpet-root">
                                <!-- Thruster plasma -->
                                <g class="jpet-tail" style="transform-origin: 60px 92px;">
                                    <ellipse cx="60" cy="95" rx="16" ry="7" fill="url(#${gGlow})"/>
                                    <path d="M 48 86 L 72 86 L 67 93 L 53 93 Z" fill="#0f172a" stroke="#22d3ee" stroke-width="1.6"/>
                                    <rect x="53" y="92" width="14" height="3" rx="1.5" fill="#67e8f9"/>
                                </g>
                                <!-- Side Floating Wings -->
                                <g class="jpet-leg jpet-leg-fl" style="transform-origin: 20px 58px;">
                                    <path d="M 18 46 L 8 54 L 14 68 L 21 64 Z" fill="url(#${gShell})" stroke="#22d3ee" stroke-width="1.6" stroke-linejoin="round"/>
                                    <line x1="12" y1="55" x2="17" y2="55" stroke="#f472b6" stroke-width="2" stroke-linecap="round"/>
                                </g>
                                <g class="jpet-leg jpet-leg-fr" style="transform-origin: 100px 58px;">
                                    <path d="M 102 46 L 112 54 L 106 68 L 99 64 Z" fill="url(#${gShell})" stroke="#22d3ee" stroke-width="1.6" stroke-linejoin="round"/>
                                    <line x1="103" y1="55" x2="108" y2="55" stroke="#f472b6" stroke-width="2" stroke-linecap="round"/>
                                </g>
                                <!-- Holo Cat Ears -->
                                <g class="jpet-ear-left" style="transform-origin: 36px 28px;">
                                    <path d="M 27 36 L 24 12 L 48 25 Z" fill="rgba(34,211,238,0.18)" stroke="#22d3ee" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 31 31 L 29 19 L 42 26 Z" fill="#22d3ee" opacity="0.45"/>
                                </g>
                                <g class="jpet-ear-right" style="transform-origin: 84px 28px;">
                                    <path d="M 93 36 L 96 12 L 72 25 Z" fill="rgba(34,211,238,0.18)" stroke="#22d3ee" stroke-width="2" stroke-linejoin="round"/>
                                    <path d="M 89 31 L 91 19 L 78 26 Z" fill="#22d3ee" opacity="0.45"/>
                                </g>
                                <!-- Main Sphere Chassis -->
                                <circle cx="60" cy="56" r="34" fill="url(#${gShell})" stroke="#475569" stroke-width="2"/>
                                <path d="M 34 34 A 34 34 0 0 1 86 34" fill="none" stroke="#22d3ee" stroke-width="2" opacity="0.7" stroke-linecap="round"/>
                                <!-- Antenna dot -->
                                <circle cx="60" cy="24" r="3" fill="#f472b6"/>
                                <!-- Glass Visor -->
                                <rect x="30" y="39" width="60" height="32" rx="14" fill="url(#${gVisor})" stroke="#22d3ee" stroke-width="1.8"/>
                                <!-- LED Eyes: Normal -->
                                <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 60px 55px;">
                                    <rect x="41" y="48" width="11" height="14" rx="5.5" fill="#22d3ee"/>
                                    <rect x="68" y="48" width="11" height="14" rx="5.5" fill="#22d3ee"/>
                                    <rect x="44" y="50" width="3" height="4" rx="1.5" fill="#ecfeff"/>
                                    <rect x="71" y="50" width="3" height="4" rx="1.5" fill="#ecfeff"/>
                                </g>
                                <!-- LED Eyes: Happy -->
                                <g class="jpet-eyes-happy">
                                    <path d="M 39 58 L 46 50 L 53 58" fill="none" stroke="#67e8f9" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
                                    <path d="M 67 58 L 74 50 L 81 58" fill="none" stroke="#67e8f9" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
                                    <path d="M 55 62 Q 60 66 65 62" fill="none" stroke="#f472b6" stroke-width="2.2" stroke-linecap="round"/>
                                </g>
                                <!-- LED Eyes: Scruffed -->
                                <g class="jpet-eyes-scruffed">
                                    <rect x="44" y="47" width="4.5" height="10" rx="2" fill="#fbbf24"/>
                                    <circle cx="46.2" cy="61" r="2.3" fill="#fbbf24"/>
                                    <rect x="71.5" y="47" width="4.5" height="10" rx="2" fill="#fbbf24"/>
                                    <circle cx="73.7" cy="61" r="2.3" fill="#fbbf24"/>
                                </g>
                                <!-- LED Eyes: Sleeping -->
                                <g class="jpet-eyes-sleep">
                                    <line x1="40" y1="55" x2="52" y2="55" stroke="#22d3ee" stroke-width="2.8" stroke-linecap="round" opacity="0.65"/>
                                    <line x1="68" y1="55" x2="80" y2="55" stroke="#22d3ee" stroke-width="2.8" stroke-linecap="round" opacity="0.65"/>
                                </g>
                                <!-- Subtle LED cheeks -->
                                <rect x="34" y="59" width="5" height="2.4" rx="1" fill="#f472b6" opacity="0.75"/>
                                <rect x="81" y="59" width="5" height="2.4" rx="1" fill="#f472b6" opacity="0.75"/>
                            </g>
                            <text class="jpet-zzz" x="88" y="20" font-size="12" font-weight="700" font-family="monospace" fill="#22d3ee">LOW</text>
                        </svg>
                    `
                },
            },
            {
                id: 'ink_koi',
                name: '墨韻',
                species: '水墨錦鯉',
                style: 'guofeng',
                styleLabel: '水墨國風',
                tagline: '東方侘寂筆墨美學・悠游螢幕的招福紅白錦鯉',
                accent: '#c94a38',
                stageBg:
                    'radial-gradient(circle at 50% 60%, rgba(201,74,56,0.16), transparent 68%)',
                motion: 'glide',
                particles: ['🌸', '🫧', '🏮', '✨'],
                messages: [
                    '歲月靜好，帳目清明，福氣自然游來 🌸',
                    '錦鯉躍過螢幕，祝你今天荷包順心！',
                    '細水長流，才是長久理財之道 🫧',
                    '墨韻輕擺尾鰭，為你帶來今日好運氣 🏮',
                    '不急不躁，一筆一劃記下生活風景。',
                    '願你年年有餘，月月結餘！',
                ],
                expenseMessages: [
                    '水過留痕，這筆開銷已妥善記下 🫧',
                    '知所進退，花得明白便是好帳！',
                    '輕輕點墨，完成今日一筆紀錄 🌸',
                ],
                incomeMessages: [
                    '錦鯉報喜！財源如活水般湧入 🏮✨',
                    '年年有餘，今日喜添進帳！',
                    '好兆頭！墨韻躍水為你喝采 🌸',
                ],
                renderSvg(uid) {
                    const gBody = `${uid}-koi-body`
                    const gFin = `${uid}-koi-fin`
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg" aria-hidden="true">
                            <defs>
                                <linearGradient id="${gBody}" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stop-color="#fffdf9"/>
                                    <stop offset="65%" stop-color="#f5efe6"/>
                                    <stop offset="100%" stop-color="#e5dccf"/>
                                </linearGradient>
                                <linearGradient id="${gFin}" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stop-color="#f9e3dc" stop-opacity="0.9"/>
                                    <stop offset="100%" stop-color="#c94a38" stop-opacity="0.55"/>
                                </linearGradient>
                            </defs>
                            <!-- Ink Water Ripple -->
                            <ellipse class="jpet-shadow" cx="60" cy="106" rx="34" ry="7" fill="none" stroke="rgba(44,44,44,0.16)" stroke-width="1.6" stroke-dasharray="10 6"/>
                            <g class="jpet-root">
                                <!-- Flowing Tail Fin -->
                                <g class="jpet-tail" style="transform-origin: 36px 64px;">
                                    <path d="M 38 64 Q 14 42 8 52 Q 20 62 10 76 Q 22 86 38 68 Z" fill="url(#${gFin})" stroke="#2c2c2c" stroke-width="1.8" stroke-linejoin="round"/>
                                    <path d="M 32 63 Q 20 55 14 55" stroke="#c94a38" stroke-width="1.2" opacity="0.65" fill="none"/>
                                    <path d="M 32 66 Q 20 71 15 74" stroke="#c94a38" stroke-width="1.2" opacity="0.65" fill="none"/>
                                </g>
                                <!-- Pectoral Fins -->
                                <g class="jpet-leg jpet-leg-fl" style="transform-origin: 64px 42px;">
                                    <path d="M 62 43 Q 50 18 39 27 Q 45 41 56 46 Z" fill="url(#${gFin})" stroke="#2c2c2c" stroke-width="1.6"/>
                                </g>
                                <g class="jpet-leg jpet-leg-fr" style="transform-origin: 64px 80px;">
                                    <path d="M 62 79 Q 50 102 39 93 Q 45 80 56 76 Z" fill="url(#${gFin})" stroke="#2c2c2c" stroke-width="1.6"/>
                                </g>
                                <!-- Koi Body -->
                                <path d="M 35 64 Q 44 36 78 38 Q 106 42 108 61 Q 106 81 78 84 Q 44 86 35 64 Z" fill="url(#${gBody})" stroke="#2c2c2c" stroke-width="2.2" stroke-linejoin="round"/>
                                <!-- Vermilion & Ink Markings (Kohaku/Sanke) -->
                                <path d="M 68 39 Q 88 39 95 50 Q 84 62 72 56 Q 62 50 68 39 Z" fill="#c94a38" opacity="0.92"/>
                                <path d="M 45 55 Q 58 46 65 58 Q 58 72 44 68 Z" fill="#c94a38" opacity="0.88"/>
                                <ellipse cx="64" cy="74" rx="8" ry="5" fill="#2c2c2c" opacity="0.82" transform="rotate(-12 64 74)"/>
                                <ellipse cx="47" cy="49" rx="4.5" ry="3" fill="#2c2c2c" opacity="0.75"/>
                                <!-- Whiskers (Barbels) -->
                                <path d="M 104 54 Q 113 48 116 44" fill="none" stroke="#c94a38" stroke-width="1.8" stroke-linecap="round"/>
                                <path d="M 104 68 Q 113 74 116 78" fill="none" stroke="#c94a38" stroke-width="1.8" stroke-linecap="round"/>
                                <!-- Eyes: Normal -->
                                <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 94px 55px;">
                                    <circle cx="94" cy="54" r="4.2" fill="#1f1f1f"/>
                                    <circle cx="95.4" cy="52.6" r="1.4" fill="#ffffff"/>
                                </g>
                                <!-- Eyes: Happy -->
                                <g class="jpet-eyes-happy">
                                    <path d="M 89 55 Q 94 49 99 55" fill="none" stroke="#1f1f1f" stroke-width="2.4" stroke-linecap="round"/>
                                </g>
                                <!-- Eyes: Scruffed -->
                                <g class="jpet-eyes-scruffed">
                                    <circle cx="94" cy="54" r="5.5" fill="#ffffff" stroke="#1f1f1f" stroke-width="1.8"/>
                                    <circle cx="94" cy="54" r="2.2" fill="#1f1f1f"/>
                                </g>
                                <!-- Eyes: Sleeping -->
                                <g class="jpet-eyes-sleep">
                                    <path d="M 89 54 Q 94 58 99 54" fill="none" stroke="#1f1f1f" stroke-width="2.2" stroke-linecap="round"/>
                                </g>
                                <!-- Blush -->
                                <ellipse cx="90" cy="64" rx="4.5" ry="2.6" fill="#e07a5f" opacity="0.42"/>
                            </g>
                            <text class="jpet-zzz" x="88" y="24" font-size="14" font-weight="700" fill="#8c3b2f">Zzz</text>
                        </svg>
                    `
                },
            },
            {
                id: 'star_ghost',
                name: '小幽',
                species: '星塵幽靈',
                style: 'fantasy',
                styleLabel: '奇幻精靈',
                tagline: '戴著魔法尖帽的星光小精靈・溫柔飄浮陪你理財',
                accent: '#8b5cf6',
                stageBg:
                    'radial-gradient(circle at 50% 58%, rgba(167,139,250,0.24), transparent 68%)',
                motion: 'float',
                particles: ['✨', '🌙', '💫', '🔮'],
                messages: [
                    '呼哇～小幽施展了「荷包守衛魔法」✨',
                    '別怕，我是只會吃掉焦慮的可愛幽靈喔！',
                    '星光閃閃，今晚也別忘了記錄花費 🌙',
                    '飄呀飄～看到你認真生活我就很開心 💫',
                    '魔法帽裡藏著滿滿的省錢靈感喔！',
                    '咻～給你撒一把好運星塵 ✨',
                ],
                expenseMessages: [
                    '星光羽毛筆幫你寫進魔法帳本囉 ✨',
                    '這筆支出已封印歸檔，清清楚楚 🔮',
                    '小幽飄過來確認：記帳魔法成功！',
                ],
                incomeMessages: [
                    '哇啊！星光寶庫發光了！恭喜進帳 💫✨',
                    '魔力值大幅回升！財富星塵滿滿 🌙',
                    '小幽轉圈圈灑星星幫你慶祝！',
                ],
                renderSvg(uid) {
                    const gGhost = `${uid}-sg-body`
                    const gHat = `${uid}-sg-hat`
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg" aria-hidden="true">
                            <defs>
                                <linearGradient id="${gGhost}" x1="0%" y1="0%" x2="0%" y2="100%">
                                    <stop offset="0%" stop-color="#f7f4ff"/>
                                    <stop offset="65%" stop-color="#e3d7ff"/>
                                    <stop offset="100%" stop-color="#c4b5fd" stop-opacity="0.88"/>
                                </linearGradient>
                                <linearGradient id="${gHat}" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stop-color="#4c1d95"/>
                                    <stop offset="100%" stop-color="#312e81"/>
                                </linearGradient>
                            </defs>
                            <ellipse class="jpet-shadow" cx="60" cy="109" rx="24" ry="5" fill="rgba(124,58,237,0.18)"/>
                            <g class="jpet-root">
                                <!-- Orbiting Mini Star -->
                                <g class="jpet-tail" style="transform-origin: 60px 58px;">
                                    <path d="M 102 36 L 104.5 42 L 110.5 44.5 L 104.5 47 L 102 53 L 99.5 47 L 93.5 44.5 L 99.5 42 Z" fill="#fde047" stroke="#eab308" stroke-width="1"/>
                                    <circle cx="19" cy="50" r="2.6" fill="#fde047" opacity="0.85"/>
                                </g>
                                <!-- Little Floating Arms -->
                                <g class="jpet-leg jpet-leg-fl" style="transform-origin: 32px 66px;">
                                    <path d="M 32 62 Q 18 68 23 76 Q 30 78 36 72 Z" fill="url(#${gGhost})" stroke="#7c3aed" stroke-width="1.8"/>
                                </g>
                                <g class="jpet-leg jpet-leg-fr" style="transform-origin: 88px 66px;">
                                    <path d="M 88 62 Q 102 68 97 76 Q 90 78 84 72 Z" fill="url(#${gGhost})" stroke="#7c3aed" stroke-width="1.8"/>
                                </g>
                                <!-- Ghost Body -->
                                <path d="M 28 60 Q 28 31 60 31 Q 92 31 92 60 L 94 91 Q 85 99 77 91 Q 68 100 60 91 Q 52 100 43 91 Q 35 99 26 91 Z" fill="url(#${gGhost})" stroke="#7c3aed" stroke-width="2" stroke-linejoin="round"/>
                                <!-- Wizard Hat -->
                                <g class="jpet-ear-left" style="transform-origin: 60px 33px;">
                                    <ellipse cx="60" cy="34" rx="34" ry="8" fill="url(#${gHat})" stroke="#1e1b4b" stroke-width="1.8"/>
                                    <path d="M 38 33 Q 48 12 72 6 Q 68 18 81 33 Z" fill="url(#${gHat})" stroke="#1e1b4b" stroke-width="1.8" stroke-linejoin="round"/>
                                    <path d="M 41 30 Q 60 34 79 30" fill="none" stroke="#facc15" stroke-width="3.2" stroke-linecap="round"/>
                                    <circle cx="60" cy="21" r="2.2" fill="#fde047"/>
                                </g>
                                <!-- Eyes: Normal -->
                                <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 60px 58px;">
                                    <ellipse cx="47" cy="58" rx="5.2" ry="6.2" fill="#2e1065"/>
                                    <ellipse cx="73" cy="58" rx="5.2" ry="6.2" fill="#2e1065"/>
                                    <circle cx="45.2" cy="55.5" r="2" fill="#ffffff"/>
                                    <circle cx="71.2" cy="55.5" r="2" fill="#ffffff"/>
                                </g>
                                <!-- Eyes: Happy -->
                                <g class="jpet-eyes-happy">
                                    <path d="M 41 59 Q 47 52 53 59" fill="none" stroke="#2e1065" stroke-width="2.8" stroke-linecap="round"/>
                                    <path d="M 67 59 Q 73 52 79 59" fill="none" stroke="#2e1065" stroke-width="2.8" stroke-linecap="round"/>
                                </g>
                                <!-- Eyes: Scruffed -->
                                <g class="jpet-eyes-scruffed">
                                    <circle cx="47" cy="58" r="6.5" fill="#ffffff" stroke="#2e1065" stroke-width="2"/>
                                    <circle cx="73" cy="58" r="6.5" fill="#ffffff" stroke="#2e1065" stroke-width="2"/>
                                    <circle cx="47" cy="58" r="2.5" fill="#2e1065"/>
                                    <circle cx="73" cy="58" r="2.5" fill="#2e1065"/>
                                </g>
                                <!-- Eyes: Sleeping -->
                                <g class="jpet-eyes-sleep">
                                    <path d="M 42 58 Q 47 63 52 58" fill="none" stroke="#2e1065" stroke-width="2.4" stroke-linecap="round"/>
                                    <path d="M 68 58 Q 73 63 78 58" fill="none" stroke="#2e1065" stroke-width="2.4" stroke-linecap="round"/>
                                </g>
                                <!-- Mouth & Blush -->
                                <path d="M 56 66 Q 60 70 64 66" fill="none" stroke="#2e1065" stroke-width="2" stroke-linecap="round"/>
                                <ellipse cx="38" cy="65" rx="5.5" ry="3" fill="#f472b6" opacity="0.45"/>
                                <ellipse cx="82" cy="65" rx="5.5" ry="3" fill="#f472b6" opacity="0.45"/>
                            </g>
                            <text class="jpet-zzz" x="88" y="20" font-size="14" font-weight="700" fill="#7c3aed">Zzz</text>
                        </svg>
                    `
                },
            },
            {
                id: 'minimal_dango',
                name: '白玉',
                species: '極簡糰子',
                style: 'minimal',
                styleLabel: '極簡幾何',
                tagline: '純粹侘寂極簡風・頭頂抹茶嫩芽的靜謐小糰子',
                accent: '#6a9c89',
                stageBg:
                    'radial-gradient(circle at 50% 62%, rgba(106,156,137,0.18), transparent 68%)',
                motion: 'zen',
                particles: ['🍵', '🌿', '☁️', '✨'],
                messages: [
                    '簡單記帳，把注意力留給真正重要的事 🍵',
                    '深呼吸，今天的收支也很平穩。',
                    '少一點衝動，多一點餘裕 🌿',
                    '白玉安靜地在角落陪著你 ☁️',
                    '細小而持續的累積，最有力道。',
                    '泡杯茶，慢慢整理這個月的帳本吧 🍵',
                ],
                expenseMessages: [
                    '已安穩記下這筆支出 🌿',
                    '清楚每一筆去向，心裡就踏實。',
                    '記帳完成，輕盈無負擔 ☁️',
                ],
                incomeMessages: [
                    '收穫滿滿，嫩芽好像又長高了一點 🌿✨',
                    '太好了，替未來多留了一份餘裕 🍵',
                    '穩穩進帳，白玉為你微笑！',
                ],
                renderSvg(uid) {
                    const gMochi = `${uid}-md-body`
                    return `
                        <svg viewBox="0 0 120 120" class="jpet-svg" aria-hidden="true">
                            <defs>
                                <radialGradient id="${gMochi}" cx="42%" cy="35%" r="65%">
                                    <stop offset="0%" stop-color="#ffffff"/>
                                    <stop offset="72%" stop-color="#f7f3eb"/>
                                    <stop offset="100%" stop-color="#e8dfd1"/>
                                </radialGradient>
                            </defs>
                            <ellipse class="jpet-shadow" cx="60" cy="107" rx="33" ry="6" fill="rgba(74,68,60,0.12)"/>
                            <g class="jpet-root">
                                <!-- Matcha Leaf Sprout -->
                                <g class="jpet-tail" style="transform-origin: 60px 36px;">
                                    <path d="M 60 38 Q 60 27 60 22" fill="none" stroke="#538270" stroke-width="2.4" stroke-linecap="round"/>
                                    <path d="M 60 27 Q 45 14 42 25 Q 48 33 60 28 Z" fill="#6a9c89" stroke="#466e5f" stroke-width="1.6" stroke-linejoin="round"/>
                                    <path d="M 60 24 Q 75 12 78 23 Q 72 31 60 26 Z" fill="#82b5a1" stroke="#466e5f" stroke-width="1.6" stroke-linejoin="round"/>
                                </g>
                                <!-- Clean Mochi Silhouette -->
                                <path d="M 22 76 Q 21 37 60 37 Q 99 37 98 76 Q 98 100 60 100 Q 22 100 22 76 Z" fill="url(#${gMochi})" stroke="#5c554c" stroke-width="2.2"/>
                                <!-- Subtle geometric specular highlight -->
                                <path d="M 35 52 Q 44 44 55 44" fill="none" stroke="#ffffff" stroke-width="3.5" stroke-linecap="round" opacity="0.85"/>
                                <!-- Eyes: Normal -->
                                <g class="jpet-eyes jpet-eyes-normal" style="transform-origin: 60px 67px;">
                                    <circle cx="46" cy="67" r="3.4" fill="#3f3a34"/>
                                    <circle cx="74" cy="67" r="3.4" fill="#3f3a34"/>
                                </g>
                                <!-- Eyes: Happy -->
                                <g class="jpet-eyes-happy">
                                    <path d="M 41 68 Q 46 62 51 68" fill="none" stroke="#3f3a34" stroke-width="2.4" stroke-linecap="round"/>
                                    <path d="M 69 68 Q 74 62 79 68" fill="none" stroke="#3f3a34" stroke-width="2.4" stroke-linecap="round"/>
                                </g>
                                <!-- Eyes: Scruffed -->
                                <g class="jpet-eyes-scruffed">
                                    <circle cx="46" cy="67" r="5" fill="#ffffff" stroke="#3f3a34" stroke-width="1.8"/>
                                    <circle cx="74" cy="67" r="5" fill="#ffffff" stroke="#3f3a34" stroke-width="1.8"/>
                                    <circle cx="46" cy="67" r="1.8" fill="#3f3a34"/>
                                    <circle cx="74" cy="67" r="1.8" fill="#3f3a34"/>
                                </g>
                                <!-- Eyes: Sleeping -->
                                <g class="jpet-eyes-sleep">
                                    <line x1="41" y1="67" x2="51" y2="67" stroke="#3f3a34" stroke-width="2.2" stroke-linecap="round"/>
                                    <line x1="69" y1="67" x2="79" y2="67" stroke="#3f3a34" stroke-width="2.2" stroke-linecap="round"/>
                                </g>
                                <!-- Minimal Smile & Blush -->
                                <path d="M 56 73 Q 60 76.5 64 73" fill="none" stroke="#3f3a34" stroke-width="1.8" stroke-linecap="round"/>
                                <circle cx="37" cy="73" r="3.8" fill="#e5989b" opacity="0.42"/>
                                <circle cx="83" cy="73" r="3.8" fill="#e5989b" opacity="0.42"/>
                            </g>
                            <text class="jpet-zzz" x="88" y="30" font-size="13" font-weight="700" fill="#538270">Zzz</text>
                        </svg>
                    `
                },
            },
        ]

        const LEVEL_TITLES = [
            '初次見面',
            '好奇夥伴',
            '記帳小幫手',
            '貼心室友',
            '默契拍檔',
            '理財守護者',
            '金庫總管',
            '靈魂摯友',
            '傳奇招財獸',
            '永恆記帳大師',
        ]

        const DEFAULT_SETTINGS = {
            petId: 'orange_cat',
            nickname: '',
            size: 80,
            visible: true,
            wander: true,
            activity: 'normal', // calm | normal | lively
            feedbackMode: 'both', // bubble | toast | both
            reactToRecords: true,
            autoSleep: true,
        }

        const DEFAULT_STATS = {
            petsCount: 0,
            recordsWitnessed: 0,
            xp: 0,
        }

        const loadSettings = () => {
            const saved = context.storage.getJSON('settings') || {}
            const merged = { ...DEFAULT_SETTINGS, ...saved }
            if (!PETS.some(p => p.id === merged.petId)) {
                merged.petId = DEFAULT_SETTINGS.petId
            }
            return merged
        }

        const loadStats = () => {
            const saved = context.storage.getJSON('stats') || {}
            return { ...DEFAULT_STATS, ...saved }
        }

        const settings = loadSettings()
        const stats = loadStats()
        let activeStyleFilter = 'all'
        let studioContainer = null

        const saveSettings = () => context.storage.setJSON('settings', settings)
        const saveStats = () => context.storage.setJSON('stats', stats)

        const getCurrentPet = () =>
            PETS.find(p => p.id === settings.petId) || PETS[0]

        const getDisplayName = (petObj = getCurrentPet()) =>
            settings.nickname.trim() || petObj.name

        const getLevelInfo = () => {
            const xp = Math.max(0, Number(stats.xp) || 0)
            const level = Math.min(10, Math.floor(Math.sqrt(xp / 5)) + 1)
            const currentFloor = 5 * Math.pow(level - 1, 2)
            const nextCeil = level >= 10 ? currentFloor : 5 * Math.pow(level, 2)
            const progress =
                level >= 10
                    ? 100
                    : Math.min(
                          100,
                          Math.round(
                              ((xp - currentFloor) /
                                  Math.max(1, nextCeil - currentFloor)) *
                                  100
                          )
                      )
            return {
                level,
                title: LEVEL_TITLES[level - 1] || LEVEL_TITLES[0],
                xp,
                nextCeil,
                progress,
            }
        }

        const gainXp = (amount, kind) => {
            stats.xp = (stats.xp || 0) + amount
            if (kind === 'pet') stats.petsCount = (stats.petsCount || 0) + 1
            if (kind === 'record')
                stats.recordsWitnessed = (stats.recordsWitnessed || 0) + 1
            saveStats()
            refreshStudioStats()
        }

        // ==================== 注入全域樣式 ====================
        const existingStyle = document.getElementById('pet-plugin-styles')
        if (existingStyle) existingStyle.remove()

        const style = document.createElement('style')
        style.id = 'pet-plugin-styles'
        style.textContent = `
            /* ===== Pet Animations ===== */
            @keyframes jpet-float-up {
                0% { opacity: 1; transform: translate(-50%, 0) scale(0.9) rotate(-8deg); }
                60% { opacity: 1; }
                100% { opacity: 0; transform: translate(-50%, -44px) scale(1.45) rotate(12deg); }
            }
            @keyframes jpet-tail-swish {
                0%, 100% { transform: rotate(-4deg); }
                50% { transform: rotate(9deg); }
            }
            @keyframes jpet-blink {
                0%, 45%, 51%, 100% { transform: scaleY(1); }
                48% { transform: scaleY(0.08); }
            }
            @keyframes jpet-ear-twitch {
                0%, 86%, 100% { transform: rotate(0deg); }
                90% { transform: rotate(-8deg); }
                94% { transform: rotate(3deg); }
            }
            @keyframes jpet-breathe {
                0%, 100% { transform: translateY(0) scaleY(1); }
                50% { transform: translateY(1.8px) scaleY(0.985); }
            }
            @keyframes jpet-hover {
                0%, 100% { transform: translateY(0); }
                50% { transform: translateY(-6px); }
            }
            @keyframes jpet-walk-bounce {
                0%, 100% { transform: translateY(0) rotate(0deg); }
                25% { transform: translateY(-5px) rotate(-2deg); }
                75% { transform: translateY(-5px) rotate(2deg); }
            }
            @keyframes jpet-hop-move {
                0%, 100% { transform: translateY(0) scale(1.06, 0.92); }
                45% { transform: translateY(-12px) scale(0.94, 1.08); }
            }
            @keyframes jpet-glide-move {
                0%, 100% { transform: translateY(0) rotate(-3deg); }
                50% { transform: translateY(-4px) rotate(3deg); }
            }
            @keyframes jpet-struggle {
                0%, 100% { transform: rotate(7deg); }
                50% { transform: rotate(-7deg); }
            }
            @keyframes jpet-legs-dangle {
                0%, 100% { transform: rotate(-12deg); }
                50% { transform: rotate(12deg); }
            }
            @keyframes jpet-happy-jump {
                0% { transform: translateY(0) scale(1, 1); }
                20% { transform: translateY(3px) scale(1.1, 0.88); }
                52% { transform: translateY(-20px) scale(0.94, 1.08); }
                80% { transform: translateY(2px) scale(1.04, 0.96); }
                100% { transform: translateY(0) scale(1, 1); }
            }
            @keyframes jpet-zzz-float {
                0%, 100% { opacity: 0.25; transform: translate(0, 3px) scale(0.85); }
                50% { opacity: 1; transform: translate(4px, -6px) scale(1.08); }
            }
            @keyframes jpet-bubble-in {
                0% { opacity: 0; translate: 0 6px; scale: 0.94; }
                100% { opacity: 1; translate: 0 0; scale: 1; }
            }

            /* ===== Core Pet Container ===== */
            #screen-pet {
                position: fixed;
                z-index: 10000;
                cursor: grab;
                touch-action: none;
                user-select: none;
                -webkit-user-select: none;
                filter: drop-shadow(0 5px 8px rgba(0, 0, 0, 0.22));
                transition: left 0.4s ease-in-out, top 0.4s ease-in-out, opacity 0.2s ease;
            }
            #screen-pet.jpet-hidden {
                display: none !important;
            }
            #screen-pet.pet-scruffed {
                cursor: grabbing !important;
                transition: none !important;
                filter: drop-shadow(0 16px 14px rgba(0, 0, 0, 0.26)) !important;
            }
            .jpet-flip-layer,
            .jpet-motion-layer {
                width: 100%;
                height: 100%;
                pointer-events: none;
            }
            .pet-flipped .jpet-flip-layer {
                transform: scaleX(-1);
            }
            .pet-happy .jpet-motion-layer {
                animation: jpet-happy-jump 0.55s cubic-bezier(0.22, 1, 0.36, 1);
            }

            /* ===== SVG Internal Animations ===== */
            .jpet-svg {
                width: 100%;
                height: 100%;
                overflow: visible;
                display: block;
            }
            .jpet-pixel-svg {
                image-rendering: pixelated;
            }
            .jpet-root {
                transform-origin: 60px 64px;
                animation: jpet-breathe 2.6s ease-in-out infinite;
            }
            .jpet-motion-hover .jpet-root,
            .jpet-motion-float .jpet-root {
                animation: jpet-hover 2.8s ease-in-out infinite;
            }
            .jpet-motion-glide .jpet-root {
                animation: jpet-glide-move 3s ease-in-out infinite;
            }
            .jpet-tail {
                animation: jpet-tail-swish 2.8s ease-in-out infinite;
            }
            .jpet-eyes-normal {
                animation: jpet-blink 4.2s infinite;
            }
            .jpet-ear-left {
                animation: jpet-ear-twitch 6.5s ease-in-out infinite;
            }
            .jpet-ear-right {
                animation: jpet-ear-twitch 8.2s ease-in-out 2s infinite;
            }

            /* Expression Visibility */
            .jpet-eyes-happy,
            .jpet-eyes-scruffed,
            .jpet-eyes-sleep,
            .jpet-zzz {
                display: none;
            }
            .pet-happy .jpet-eyes-normal,
            .pet-scruffed .jpet-eyes-normal,
            .pet-sleeping .jpet-eyes-normal {
                display: none;
            }
            .pet-happy .jpet-eyes-happy {
                display: block;
            }
            .pet-scruffed .jpet-eyes-scruffed {
                display: block;
            }
            .pet-sleeping .jpet-eyes-sleep {
                display: block;
            }
            .pet-sleeping .jpet-zzz {
                display: block;
                animation: jpet-zzz-float 2.4s ease-in-out infinite;
            }

            /* State: Walking */
            .pet-walking.jpet-motion-walk .jpet-root,
            .pet-walking.jpet-motion-zen .jpet-root {
                animation: jpet-walk-bounce 0.42s ease-in-out infinite;
            }
            .pet-walking.jpet-motion-hop .jpet-root {
                animation: jpet-hop-move 0.45s ease-in-out infinite;
            }
            .pet-walking.jpet-motion-hover .jpet-root,
            .pet-walking.jpet-motion-float .jpet-root,
            .pet-walking.jpet-motion-glide .jpet-root {
                animation: jpet-glide-move 0.7s ease-in-out infinite;
            }
            .pet-walking .jpet-tail {
                animation: jpet-tail-swish 0.75s ease-in-out infinite;
            }

            /* State: Scruffed */
            .pet-scruffed .jpet-root {
                transform-origin: 60px 22px;
                animation: jpet-struggle 0.75s ease-in-out infinite !important;
            }
            .pet-scruffed .jpet-leg {
                animation: jpet-legs-dangle 0.28s ease-in-out infinite;
            }
            .pet-scruffed .jpet-tail {
                animation: jpet-tail-swish 0.4s ease-in-out infinite;
            }
            .pet-scruffed .jpet-shadow {
                opacity: 0.25;
                transform: scale(0.75);
                transform-origin: 60px 108px;
            }

            /* State: Sleeping */
            .pet-sleeping .jpet-root {
                animation: jpet-breathe 4s ease-in-out infinite;
            }
            .pet-sleeping .jpet-tail {
                animation-duration: 6s;
            }

            /* ===== Speech Bubble & Quick Controls ===== */
            .jpet-bubble {
                position: absolute;
                bottom: calc(100% + 10px);
                left: 50%;
                transform: translateX(-50%);
                background: rgb(var(--theme-surface, 255 255 255));
                color: rgb(var(--theme-text-primary, 45 55 72));
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                border-radius: 14px;
                padding: 7px 12px;
                font-size: 12px;
                line-height: 1.45;
                font-weight: 500;
                white-space: nowrap;
                max-width: 230px;
                overflow: hidden;
                text-overflow: ellipsis;
                box-shadow: 0 8px 20px rgba(0, 0, 0, 0.14);
                pointer-events: none;
                z-index: 10002;
                animation: jpet-bubble-in 0.22s ease-out forwards;
            }
            .jpet-bubble::after {
                content: '';
                position: absolute;
                top: 100%;
                left: 50%;
                margin-left: -5px;
                border-width: 5px;
                border-style: solid;
                border-color: rgb(var(--theme-surface, 255 255 255)) transparent transparent transparent;
            }
            .jpet-bubble.jpet-bubble-below {
                bottom: auto;
                top: calc(100% + 10px);
            }
            .jpet-bubble.jpet-bubble-below::after {
                top: auto;
                bottom: 100%;
                border-color: transparent transparent rgb(var(--theme-surface, 255 255 255)) transparent;
            }
            .jpet-bubble.jpet-bubble-align-right {
                left: auto;
                right: 0;
                transform: none;
            }
            .jpet-bubble.jpet-bubble-align-right::after {
                left: auto;
                right: 26px;
                margin-left: 0;
            }
            .jpet-bubble.jpet-bubble-align-left {
                left: 0;
                transform: none;
            }
            .jpet-bubble.jpet-bubble-align-left::after {
                left: 26px;
                margin-left: 0;
            }

            .jpet-menu-trigger {
                position: absolute;
                right: -4px;
                bottom: -2px;
                width: 24px;
                height: 24px;
                border-radius: 999px;
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-surface, 255 255 255) / 0.92);
                color: rgb(var(--theme-primary, 51 74 82));
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 11px;
                cursor: pointer;
                opacity: 0.42;
                transition: opacity 0.18s ease, transform 0.18s ease;
                box-shadow: 0 2px 6px rgba(0, 0, 0, 0.16);
                z-index: 10003;
                padding: 0;
            }
            #screen-pet:hover .jpet-menu-trigger,
            #screen-pet.jpet-dock-open .jpet-menu-trigger,
            .jpet-menu-trigger:focus {
                opacity: 1;
                transform: scale(1.06);
            }

            .jpet-dock {
                position: absolute;
                top: calc(100% + 8px);
                left: 50%;
                transform: translateX(-50%);
                display: none;
                align-items: center;
                gap: 4px;
                padding: 5px 6px;
                border-radius: 999px;
                background: rgb(var(--theme-surface, 255 255 255) / 0.96);
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                box-shadow: 0 10px 24px rgba(0, 0, 0, 0.18);
                z-index: 10004;
                white-space: nowrap;
            }
            #screen-pet.jpet-dock-open .jpet-dock {
                display: flex;
            }
            .jpet-dock.jpet-dock-above {
                top: auto;
                bottom: calc(100% + 8px);
            }
            .jpet-dock.jpet-dock-align-right {
                left: auto;
                right: 0;
                transform: none;
            }
            .jpet-dock.jpet-dock-align-left {
                left: 0;
                transform: none;
            }
            .jpet-dock-btn {
                border: none;
                background: transparent;
                color: rgb(var(--theme-text-primary, 45 55 72));
                font-size: 12px;
                font-weight: 600;
                padding: 5px 9px;
                border-radius: 999px;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 4px;
                transition: background 0.15s ease, color 0.15s ease;
            }
            .jpet-dock-btn:hover {
                background: rgb(var(--theme-primary, 51 74 82) / 0.12);
                color: rgb(var(--theme-primary, 51 74 82));
            }

            .jpet-particle {
                position: absolute;
                left: 50%;
                top: -6px;
                font-size: 20px;
                pointer-events: none;
                animation: jpet-float-up 0.95s ease-out forwards;
                z-index: 10005;
                filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.2));
            }

            /* ===== Pet Studio Page (#pet) ===== */
            .jpet-studio {
                max-width: 820px;
                margin: 0 auto;
                padding: 16px 16px 96px;
                color: rgb(var(--theme-text-primary, 45 55 72));
            }
            @media (min-width: 768px) {
                .jpet-studio {
                    padding: 24px 24px 48px;
                }
            }
            .jpet-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                margin-bottom: 18px;
            }
            .jpet-header-left {
                display: flex;
                align-items: center;
                gap: 10px;
            }
            .jpet-icon-btn {
                width: 38px;
                height: 38px;
                border-radius: 12px;
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-surface, 255 255 255));
                color: rgb(var(--theme-text-primary, 45 55 72));
                display: inline-flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                transition: border-color 0.15s ease, transform 0.15s ease;
            }
            .jpet-icon-btn:hover {
                border-color: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-title {
                margin: 0;
                font-size: 20px;
                font-weight: 800;
                color: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-subtitle {
                margin: 2px 0 0;
                font-size: 12px;
                color: rgb(var(--theme-text-secondary, 113 128 150));
            }
            .jpet-vis-pill {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 8px 13px;
                border-radius: 999px;
                font-size: 13px;
                font-weight: 700;
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-surface, 255 255 255));
                color: rgb(var(--theme-text-primary, 45 55 72));
                cursor: pointer;
                transition: all 0.15s ease;
            }
            .jpet-vis-pill.is-on {
                background: rgb(var(--theme-primary, 51 74 82));
                color: rgb(var(--theme-surface, 255 255 255));
                border-color: rgb(var(--theme-primary, 51 74 82));
            }

            .jpet-card {
                background: rgb(var(--theme-surface, 255 255 255));
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                border-radius: 18px;
                padding: 18px;
                margin-bottom: 16px;
                box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
            }
            .jpet-stage-grid {
                display: grid;
                grid-template-columns: 1fr;
                gap: 16px;
                align-items: center;
            }
            @media (min-width: 640px) {
                .jpet-stage-grid {
                    grid-template-columns: 196px 1fr;
                }
            }
            .jpet-stage-box {
                position: relative;
                height: 176px;
                border-radius: 16px;
                border: 1px dashed rgb(var(--theme-border, 226 232 240));
                display: flex;
                align-items: center;
                justify-content: center;
                overflow: hidden;
                cursor: pointer;
            }
            .jpet-stage-pet {
                width: 124px;
                height: 124px;
                transition: transform 0.2s ease;
            }
            .jpet-stage-badge {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 3px 10px;
                border-radius: 999px;
                font-size: 11px;
                font-weight: 700;
                background: rgb(var(--theme-primary, 51 74 82) / 0.12);
                color: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-stage-name-row {
                display: flex;
                align-items: baseline;
                flex-wrap: wrap;
                gap: 8px;
                margin: 8px 0 4px;
            }
            .jpet-stage-name {
                margin: 0;
                font-size: 22px;
                font-weight: 800;
            }
            .jpet-stage-species {
                font-size: 13px;
                color: rgb(var(--theme-text-secondary, 113 128 150));
            }
            .jpet-stage-tagline {
                margin: 0 0 12px;
                font-size: 13px;
                color: rgb(var(--theme-text-secondary, 113 128 150));
            }
            .jpet-level-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                font-size: 12px;
                font-weight: 700;
                margin-bottom: 6px;
            }
            .jpet-progress-track {
                height: 8px;
                border-radius: 999px;
                background: rgb(var(--theme-border, 226 232 240) / 0.7);
                overflow: hidden;
                margin-bottom: 12px;
            }
            .jpet-progress-fill {
                height: 100%;
                border-radius: 999px;
                background: rgb(var(--theme-primary, 51 74 82));
                transition: width 0.3s ease;
            }
            .jpet-stat-chips {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
                margin-bottom: 12px;
            }
            .jpet-stat-chip {
                font-size: 12px;
                padding: 5px 10px;
                border-radius: 10px;
                background: rgb(var(--theme-bg, 245 245 243));
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                color: rgb(var(--theme-text-secondary, 113 128 150));
            }
            .jpet-stat-chip strong {
                color: rgb(var(--theme-text-primary, 45 55 72));
                margin-left: 4px;
            }
            .jpet-demo-bar {
                display: flex;
                flex-wrap: wrap;
                gap: 6px;
            }
            .jpet-demo-btn {
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-bg, 245 245 243));
                color: rgb(var(--theme-text-primary, 45 55 72));
                border-radius: 999px;
                padding: 5px 11px;
                font-size: 12px;
                font-weight: 600;
                cursor: pointer;
                transition: all 0.15s ease;
            }
            .jpet-demo-btn:hover,
            .jpet-demo-btn.is-active {
                background: rgb(var(--theme-primary, 51 74 82));
                color: rgb(var(--theme-surface, 255 255 255));
                border-color: rgb(var(--theme-primary, 51 74 82));
            }

            /* Section Titles & Filter Tabs */
            .jpet-sec-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                margin-bottom: 12px;
            }
            .jpet-sec-title {
                margin: 0;
                font-size: 16px;
                font-weight: 800;
                color: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-filters {
                display: flex;
                gap: 8px;
                overflow-x: auto;
                padding-bottom: 6px;
                margin-bottom: 12px;
                scrollbar-width: none;
            }
            .jpet-filters::-webkit-scrollbar {
                display: none;
            }
            .jpet-filter-pill {
                flex: 0 0 auto;
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-bg, 245 245 243));
                color: rgb(var(--theme-text-secondary, 113 128 150));
                padding: 6px 13px;
                border-radius: 999px;
                font-size: 12px;
                font-weight: 700;
                cursor: pointer;
                transition: all 0.15s ease;
            }
            .jpet-filter-pill.is-active {
                background: rgb(var(--theme-primary, 51 74 82));
                color: rgb(var(--theme-surface, 255 255 255));
                border-color: rgb(var(--theme-primary, 51 74 82));
            }

            /* Pet Gallery Grid */
            .jpet-gallery {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                gap: 12px;
            }
            @media (min-width: 640px) {
                .jpet-gallery {
                    grid-template-columns: repeat(3, minmax(0, 1fr));
                }
            }
            @media (min-width: 768px) {
                .jpet-gallery {
                    grid-template-columns: repeat(4, minmax(0, 1fr));
                }
            }
            .jpet-pet-card {
                position: relative;
                display: flex;
                flex-direction: column;
                align-items: center;
                text-align: center;
                padding: 14px 10px 12px;
                border-radius: 16px;
                border: 2px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-bg, 245 245 243) / 0.6);
                cursor: pointer;
                transition: transform 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
            }
            .jpet-pet-card:hover {
                transform: translateY(-2px);
                border-color: rgb(var(--theme-primary, 51 74 82) / 0.5);
            }
            .jpet-pet-card.is-selected {
                border-color: rgb(var(--theme-primary, 51 74 82));
                background: rgb(var(--theme-primary, 51 74 82) / 0.08);
                box-shadow: 0 6px 16px rgb(var(--theme-primary, 51 74 82) / 0.12);
            }
            .jpet-card-check {
                position: absolute;
                top: 8px;
                right: 8px;
                font-size: 10px;
                font-weight: 800;
                padding: 2px 7px;
                border-radius: 999px;
                background: rgb(var(--theme-primary, 51 74 82));
                color: rgb(var(--theme-surface, 255 255 255));
            }
            .jpet-card-preview {
                width: 74px;
                height: 74px;
                margin-bottom: 8px;
            }
            .jpet-card-name {
                font-size: 14px;
                font-weight: 800;
                margin: 0;
                color: rgb(var(--theme-text-primary, 45 55 72));
            }
            .jpet-card-species {
                font-size: 11px;
                color: rgb(var(--theme-text-secondary, 113 128 150));
                margin: 2px 0 6px;
            }
            .jpet-card-style {
                font-size: 10px;
                font-weight: 700;
                padding: 2px 8px;
                border-radius: 999px;
                background: rgb(var(--theme-surface, 255 255 255));
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                color: rgb(var(--theme-text-secondary, 113 128 150));
            }

            /* Settings Controls */
            .jpet-setting-list {
                display: flex;
                flex-direction: column;
                gap: 14px;
            }
            .jpet-setting-row {
                display: flex;
                flex-wrap: wrap;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding-bottom: 12px;
                border-bottom: 1px solid rgb(var(--theme-border, 226 232 240) / 0.65);
            }
            .jpet-setting-row:last-child {
                border-bottom: none;
                padding-bottom: 0;
            }
            .jpet-setting-label {
                font-size: 14px;
                font-weight: 700;
                color: rgb(var(--theme-text-primary, 45 55 72));
            }
            .jpet-setting-desc {
                font-size: 12px;
                color: rgb(var(--theme-text-secondary, 113 128 150));
                margin-top: 2px;
            }
            .jpet-input-group {
                display: flex;
                gap: 6px;
                align-items: center;
            }
            .jpet-text-input {
                width: 150px;
                padding: 7px 11px;
                border-radius: 10px;
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-bg, 245 245 243));
                color: rgb(var(--theme-text-primary, 45 55 72));
                font-size: 13px;
            }
            .jpet-btn {
                padding: 7px 14px;
                border-radius: 10px;
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                background: rgb(var(--theme-bg, 245 245 243));
                color: rgb(var(--theme-text-primary, 45 55 72));
                font-size: 13px;
                font-weight: 700;
                cursor: pointer;
                transition: all 0.15s ease;
            }
            .jpet-btn:hover {
                border-color: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-btn-primary {
                background: rgb(var(--theme-primary, 51 74 82));
                color: rgb(var(--theme-surface, 255 255 255));
                border-color: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-seg {
                display: inline-flex;
                background: rgb(var(--theme-bg, 245 245 243));
                border: 1px solid rgb(var(--theme-border, 226 232 240));
                border-radius: 10px;
                padding: 3px;
                gap: 2px;
            }
            .jpet-seg-btn {
                border: none;
                background: transparent;
                color: rgb(var(--theme-text-secondary, 113 128 150));
                padding: 5px 11px;
                border-radius: 8px;
                font-size: 12px;
                font-weight: 700;
                cursor: pointer;
                transition: all 0.15s ease;
            }
            .jpet-seg-btn.is-active {
                background: rgb(var(--theme-primary, 51 74 82));
                color: rgb(var(--theme-surface, 255 255 255));
            }
            .jpet-toggle {
                position: relative;
                width: 44px;
                height: 24px;
                border-radius: 999px;
                border: none;
                background: rgb(var(--theme-border, 226 232 240));
                cursor: pointer;
                transition: background 0.18s ease;
                padding: 0;
                flex-shrink: 0;
            }
            .jpet-toggle::after {
                content: '';
                position: absolute;
                top: 3px;
                left: 3px;
                width: 18px;
                height: 18px;
                border-radius: 999px;
                background: #ffffff;
                box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
                transition: transform 0.18s ease;
            }
            .jpet-toggle.is-on {
                background: rgb(var(--theme-primary, 51 74 82));
            }
            .jpet-toggle.is-on::after {
                transform: translateX(20px);
            }
            .jpet-action-bar {
                display: flex;
                flex-wrap: wrap;
                gap: 10px;
                margin-top: 14px;
            }
            .jpet-action-bar .jpet-btn {
                flex: 1 1 150px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                padding: 10px 14px;
            }
        `
        document.head.appendChild(style)

        // ==================== 建立懸浮寵物元素 ====================
        const existingPet = document.getElementById('screen-pet')
        if (existingPet) existingPet.remove()

        const pet = document.createElement('div')
        pet.id = 'screen-pet'

        const savedPos = context.storage.getJSON('pos')
        const clampPosition = (x, y, size = settings.size) => {
            const maxX = Math.max(0, window.innerWidth - size)
            const maxY = Math.max(0, window.innerHeight - size)
            return {
                x: Math.max(0, Math.min(maxX, x)),
                y: Math.max(0, Math.min(maxY, y)),
            }
        }

        const initialX = savedPos
            ? parseFloat(savedPos.left)
            : window.innerWidth - settings.size - 20
        const initialY = savedPos
            ? parseFloat(savedPos.top)
            : window.innerHeight - settings.size - 96
        const clampedInit = clampPosition(
            Number.isFinite(initialX)
                ? initialX
                : window.innerWidth - settings.size - 20,
            Number.isFinite(initialY)
                ? initialY
                : window.innerHeight - settings.size - 96
        )

        pet.style.left = `${clampedInit.x}px`
        pet.style.top = `${clampedInit.y}px`
        pet.style.width = `${settings.size}px`
        pet.style.height = `${settings.size}px`

        const renderFloatingPetMarkup = () => {
            const currentPet = getCurrentPet()
            pet.classList.remove(
                'jpet-motion-walk',
                'jpet-motion-hop',
                'jpet-motion-hover',
                'jpet-motion-float',
                'jpet-motion-glide',
                'jpet-motion-zen'
            )
            pet.classList.add(`jpet-motion-${currentPet.motion}`)
            pet.classList.toggle('jpet-hidden', !settings.visible)
            pet.style.width = `${settings.size}px`
            pet.style.height = `${settings.size}px`

            pet.innerHTML = `
                <div class="jpet-flip-layer">
                    <div class="jpet-motion-layer">
                        ${currentPet.renderSvg('float')}
                    </div>
                </div>
                <button type="button" class="jpet-menu-trigger" title="寵物選單" aria-label="開啟寵物選單">
                    <i class="fa-solid fa-sliders"></i>
                </button>
                <div class="jpet-dock" role="menu">
                    <button type="button" class="jpet-dock-btn" data-action="studio" title="打開寵物小屋">
                        <i class="fa-solid fa-house"></i>小屋
                    </button>
                    <button type="button" class="jpet-dock-btn" data-action="next" title="切換下一隻寵物">
                        <i class="fa-solid fa-shuffle"></i>換寵
                    </button>
                    <button type="button" class="jpet-dock-btn" data-action="sleep" title="切換小睡模式">
                        <i class="fa-solid fa-moon"></i>小睡
                    </button>
                    <button type="button" class="jpet-dock-btn" data-action="hide" title="暫時隱藏寵物">
                        <i class="fa-solid fa-eye-slash"></i>
                    </button>
                </div>
            `

            const triggerBtn = pet.querySelector('.jpet-menu-trigger')
            if (triggerBtn) {
                triggerBtn.addEventListener('mousedown', e => e.stopPropagation())
                triggerBtn.addEventListener('touchstart', e =>
                    e.stopPropagation()
                )
                triggerBtn.addEventListener('click', e => {
                    e.stopPropagation()
                    toggleDock()
                })
            }

            const dock = pet.querySelector('.jpet-dock')
            if (dock) {
                dock.addEventListener('mousedown', e => e.stopPropagation())
                dock.addEventListener('touchstart', e => e.stopPropagation())
                dock.addEventListener('click', e => {
                    e.stopPropagation()
                    const btn = e.target.closest('.jpet-dock-btn')
                    if (!btn) return
                    const action = btn.dataset.action
                    closeDock()
                    if (action === 'studio') {
                        context.ui.navigateTo('#pet')
                    } else if (action === 'next') {
                        cycleNextPet()
                    } else if (action === 'sleep') {
                        toggleSleep()
                    } else if (action === 'hide') {
                        settings.visible = false
                        saveSettings()
                        pet.classList.add('jpet-hidden')
                        context.ui.showToast(
                            '寵物已暫時躲起來，隨時可到「桌面寵物小屋」叫回喔！',
                            'info'
                        )
                        if (studioContainer) renderStudio(studioContainer)
                    }
                })
            }
        }

        renderFloatingPetMarkup()
        document.body.appendChild(pet)

        // ==================== 狀態與互動邏輯 ====================
        let currentState = 'idle' // idle | walking | dragging | sleeping
        let wanderTimer = null
        let sleepTimer = null
        let happyTimer = null
        let bubbleTimer = null
        let bubbleEl = null

        const savePosition = (x, y) => {
            context.storage.setJSON('pos', {
                left: `${Math.round(x)}px`,
                top: `${Math.round(y)}px`,
            })
        }

        const closeDock = () => {
            pet.classList.remove('jpet-dock-open')
        }

        const toggleDock = () => {
            const willOpen = !pet.classList.contains('jpet-dock-open')
            if (willOpen) {
                const rect = pet.getBoundingClientRect()
                const dock = pet.querySelector('.jpet-dock')
                if (dock) {
                    const centerX = rect.left + rect.width / 2
                    dock.classList.toggle(
                        'jpet-dock-above',
                        rect.bottom + 54 > window.innerHeight
                    )
                    dock.classList.toggle(
                        'jpet-dock-align-right',
                        centerX > window.innerWidth - 140
                    )
                    dock.classList.toggle(
                        'jpet-dock-align-left',
                        centerX < 140
                    )
                }
                pet.classList.add('jpet-dock-open')
            } else {
                closeDock()
            }
        }

        const handleOutsideClick = e => {
            if (!pet.contains(e.target)) {
                closeDock()
            }
        }
        document.addEventListener('click', handleOutsideClick)

        const resetSleepTimer = () => {
            clearTimeout(sleepTimer)
            if (!settings.autoSleep || !settings.visible) return
            sleepTimer = setTimeout(() => {
                if (currentState === 'idle') {
                    enterSleep()
                }
            }, 45000)
        }

        const enterSleep = () => {
            clearTimeout(wanderTimer)
            currentState = 'sleeping'
            pet.classList.remove('pet-walking', 'pet-happy')
            pet.classList.add('pet-sleeping')
        }

        const wakeUp = () => {
            if (currentState === 'sleeping') {
                currentState = 'idle'
                pet.classList.remove('pet-sleeping')
            }
            resetSleepTimer()
        }

        const toggleSleep = () => {
            if (currentState === 'sleeping') {
                wakeUp()
                showFeedback(`${getDisplayName()}伸了個懶腰醒來了！`)
                scheduleWander()
            } else {
                enterSleep()
                showFeedback(`${getDisplayName()}進入小睡模式 Zzz`)
            }
        }

        const showBubble = text => {
            if (!settings.visible) return
            clearTimeout(bubbleTimer)
            if (bubbleEl) bubbleEl.remove()
            const rect = pet.getBoundingClientRect()
            bubbleEl = document.createElement('div')
            bubbleEl.className = 'jpet-bubble'
            const centerX = rect.left + rect.width / 2
            if (rect.top < 64) {
                bubbleEl.classList.add('jpet-bubble-below')
            }
            if (centerX > window.innerWidth - 130) {
                bubbleEl.classList.add('jpet-bubble-align-right')
            } else if (centerX < 130) {
                bubbleEl.classList.add('jpet-bubble-align-left')
            }
            bubbleEl.textContent = text
            pet.appendChild(bubbleEl)
            bubbleTimer = setTimeout(() => {
                if (bubbleEl) {
                    bubbleEl.remove()
                    bubbleEl = null
                }
            }, 3400)
        }

        const showFeedback = (text, toastType = 'info') => {
            if (
                settings.feedbackMode === 'bubble' ||
                settings.feedbackMode === 'both'
            ) {
                showBubble(text)
            }
            if (
                settings.feedbackMode === 'toast' ||
                settings.feedbackMode === 'both'
            ) {
                context.ui.showToast(text, toastType)
            }
        }

        const spawnParticles = (petObj, count = 2) => {
            if (!settings.visible) return
            const list = petObj.particles || ['❤️', '✨']
            for (let i = 0; i < count; i++) {
                const p = document.createElement('div')
                p.className = 'jpet-particle'
                p.textContent = list[Math.floor(Math.random() * list.length)]
                p.style.left = `${38 + Math.random() * 24}%`
                p.style.animationDelay = `${i * 0.12}s`
                pet.appendChild(p)
                setTimeout(() => p.remove(), 1100)
            }
        }

        const triggerHappyPose = () => {
            clearTimeout(happyTimer)
            pet.classList.remove('pet-happy', 'pet-sleeping')
            void pet.offsetWidth
            pet.classList.add('pet-happy')
            happyTimer = setTimeout(() => {
                pet.classList.remove('pet-happy')
            }, 950)
        }

        const triggerInteraction = () => {
            wakeUp()
            const currentPet = getCurrentPet()
            const msg =
                currentPet.messages[
                    Math.floor(Math.random() * currentPet.messages.length)
                ]
            gainXp(2, 'pet')
            triggerHappyPose()
            spawnParticles(currentPet, 2)
            showFeedback(msg, 'info')
        }

        const selectPet = (petId, announce = true) => {
            if (!PETS.some(p => p.id === petId)) return
            settings.petId = petId
            saveSettings()
            renderFloatingPetMarkup()
            wakeUp()
            const currentPet = getCurrentPet()
            triggerHappyPose()
            spawnParticles(currentPet, 3)
            if (announce) {
                showFeedback(
                    `已切換為「${getDisplayName(currentPet)}」（${currentPet.styleLabel}）！`,
                    'success'
                )
            }
            if (studioContainer) renderStudio(studioContainer)
        }

        const cycleNextPet = () => {
            const idx = PETS.findIndex(p => p.id === settings.petId)
            const next = PETS[(idx + 1) % PETS.length]
            selectPet(next.id, true)
        }

        // ==================== 拖曳與點擊 ====================
        let dragOffsetX = 0
        let dragOffsetY = 0
        let dragStartX = 0
        let dragStartY = 0
        let isDraggingMotion = false
        let dragStartTime = 0

        const getPoint = e =>
            e.type.includes('mouse')
                ? { x: e.clientX, y: e.clientY }
                : { x: e.touches[0].clientX, y: e.touches[0].clientY }

        const startDrag = e => {
            if (
                e.target.closest('.jpet-menu-trigger') ||
                e.target.closest('.jpet-dock')
            ) {
                return
            }
            closeDock()
            wakeUp()
            currentState = 'dragging'
            isDraggingMotion = false
            dragStartTime = Date.now()
            clearTimeout(wanderTimer)

            pet.classList.add('pet-scruffed')
            pet.classList.remove('pet-walking', 'pet-happy')

            const pt = getPoint(e)
            const rect = pet.getBoundingClientRect()
            dragStartX = pt.x
            dragStartY = pt.y
            dragOffsetX = pt.x - rect.left
            dragOffsetY = pt.y - rect.top

            // 鎖定目前位置，避免從 walking transition 中途被抓起時跳動
            pet.style.transition = 'none'
            pet.style.left = `${rect.left}px`
            pet.style.top = `${rect.top}px`

            bindDragListeners()
        }

        const unbindDragListeners = () => {
            document.removeEventListener('mousemove', onDrag)
            document.removeEventListener('mouseup', endDrag)
            document.removeEventListener('touchmove', onDrag)
            document.removeEventListener('touchend', endDrag)
            document.removeEventListener('touchcancel', endDrag)
        }

        const bindDragListeners = () => {
            unbindDragListeners()
            document.addEventListener('mousemove', onDrag)
            document.addEventListener('mouseup', endDrag)
            document.addEventListener('touchmove', onDrag, { passive: false })
            document.addEventListener('touchend', endDrag)
            document.addEventListener('touchcancel', endDrag)
        }

        const onDrag = e => {
            if (currentState !== 'dragging') return
            e.preventDefault()
            const pt = getPoint(e)
            const movedDist = Math.hypot(pt.x - dragStartX, pt.y - dragStartY)
            if (movedDist > 6) {
                isDraggingMotion = true
            }
            pet.style.left = `${pt.x - dragOffsetX}px`
            pet.style.top = `${pt.y - dragOffsetY}px`
        }

        const endDrag = () => {
            if (currentState !== 'dragging') return
            unbindDragListeners()

            currentState = 'idle'
            pet.classList.remove('pet-scruffed')

            const rect = pet.getBoundingClientRect()
            const clamped = clampPosition(rect.left, rect.top)
            pet.style.transition = 'left 0.2s ease, top 0.2s ease'
            pet.style.left = `${clamped.x}px`
            pet.style.top = `${clamped.y}px`
            savePosition(clamped.x, clamped.y)

            if (!isDraggingMotion && Date.now() - dragStartTime < 450) {
                triggerInteraction()
            }
            resetSleepTimer()
            scheduleWander()
        }

        pet.addEventListener('mousedown', startDrag)
        pet.addEventListener('touchstart', startDrag, { passive: false })
        pet.addEventListener('dblclick', e => {
            e.preventDefault()
            context.ui.navigateTo('#pet')
        })
        pet.addEventListener('click', e => {
            if (
                !e.target.closest('.jpet-menu-trigger') &&
                !e.target.closest('.jpet-dock')
            ) {
                e.preventDefault()
            }
        })

        // ==================== 自主散步與視窗防跑位 ====================
        const getActivityProfile = () => {
            if (settings.activity === 'calm') {
                return { minDelay: 12000, maxExtra: 14000, walkChance: 0.25 }
            }
            if (settings.activity === 'lively') {
                return { minDelay: 3500, maxExtra: 5500, walkChance: 0.65 }
            }
            return { minDelay: 6000, maxExtra: 9000, walkChance: 0.45 }
        }

        const wander = () => {
            if (
                !settings.wander ||
                !settings.visible ||
                currentState === 'dragging' ||
                currentState === 'sleeping'
            ) {
                return
            }

            const profile = getActivityProfile()
            if (Math.random() > profile.walkChance) {
                currentState = 'idle'
                pet.classList.remove('pet-walking')
                scheduleWander()
                return
            }

            currentState = 'walking'
            pet.classList.add('pet-walking')

            const rect = pet.getBoundingClientRect()
            const currentX = rect.left
            const currentY = rect.top
            const moveDist = 90 + Math.random() * 150
            const angle = Math.random() * Math.PI * 2

            const target = clampPosition(
                currentX + Math.cos(angle) * moveDist,
                currentY + Math.sin(angle) * moveDist
            )

            pet.classList.toggle('pet-flipped', target.x < currentX)

            const dist = Math.hypot(target.x - currentX, target.y - currentY)
            const speed = settings.activity === 'lively' ? 68 : 48
            const duration = Math.max(0.6, dist / speed)

            pet.style.transition = `left ${duration}s linear, top ${duration}s linear`
            pet.style.left = `${target.x}px`
            pet.style.top = `${target.y}px`

            wanderTimer = setTimeout(() => {
                if (currentState !== 'walking') return
                currentState = 'idle'
                pet.classList.remove('pet-walking')
                pet.style.transition = 'opacity 0.2s ease'
                savePosition(target.x, target.y)
                scheduleWander()
            }, duration * 1000)
        }

        const scheduleWander = () => {
            clearTimeout(wanderTimer)
            if (!settings.wander || !settings.visible) return
            const profile = getActivityProfile()
            const delay = profile.minDelay + Math.random() * profile.maxExtra
            wanderTimer = setTimeout(wander, delay)
        }

        const handleResize = () => {
            const rect = pet.getBoundingClientRect()
            const clamped = clampPosition(rect.left, rect.top)
            pet.style.left = `${clamped.x}px`
            pet.style.top = `${clamped.y}px`
        }
        window.addEventListener('resize', handleResize)

        // ==================== 記帳事件互動 Hook ====================
        const onRecordSaved = record => {
            if (!settings.reactToRecords) return
            const currentPet = getCurrentPet()
            gainXp(5, 'record')
            if (!settings.visible) return
            wakeUp()
            triggerHappyPose()
            spawnParticles(currentPet, 3)
            const pool =
                record && record.type === 'income'
                    ? currentPet.incomeMessages
                    : currentPet.expenseMessages
            const msg = pool[Math.floor(Math.random() * pool.length)]
            showBubble(msg)
        }
        context.events.on('onRecordSaveAfter', onRecordSaved)

        // ==================== 專屬寵物小屋頁面 (#pet) ====================
        const refreshStudioStats = () => {
            if (!studioContainer) return
            const lvl = getLevelInfo()
            const lvlLabel = studioContainer.querySelector('#jpet-lvl-label')
            const xpLabel = studioContainer.querySelector('#jpet-xp-label')
            const fill = studioContainer.querySelector('#jpet-lvl-fill')
            const petsStat = studioContainer.querySelector('#jpet-stat-pets')
            const recStat = studioContainer.querySelector('#jpet-stat-records')
            if (lvlLabel) lvlLabel.textContent = `LV.${lvl.level} ${lvl.title}`
            if (xpLabel)
                xpLabel.textContent =
                    lvl.level >= 10
                        ? `XP ${lvl.xp} (MAX)`
                        : `XP ${lvl.xp} / ${lvl.nextCeil}`
            if (fill) fill.style.width = `${lvl.progress}%`
            if (petsStat) petsStat.textContent = String(stats.petsCount || 0)
            if (recStat)
                recStat.textContent = String(stats.recordsWitnessed || 0)
        }

        const renderStudio = container => {
            studioContainer = container
            const currentPet = getCurrentPet()
            const lvl = getLevelInfo()
            const filteredPets =
                activeStyleFilter === 'all'
                    ? PETS
                    : PETS.filter(p => p.style === activeStyleFilter)

            container.innerHTML = `
                <div class="page active jpet-studio">
                    <div class="jpet-header">
                        <div class="jpet-header-left">
                            <button type="button" id="jpet-back-btn" class="jpet-icon-btn" aria-label="返回擴充功能">
                                <i class="fa-solid fa-chevron-left"></i>
                            </button>
                            <div>
                                <h1 class="jpet-title">桌面寵物小屋</h1>
                                <p class="jpet-subtitle">挑選不同風格的記帳夥伴，自訂專屬互動行為</p>
                            </div>
                        </div>
                        <button type="button" id="jpet-vis-btn" class="jpet-vis-pill ${settings.visible ? 'is-on' : ''}">
                            <i class="fa-solid ${settings.visible ? 'fa-eye' : 'fa-eye-slash'}"></i>
                            <span>${settings.visible ? '顯示中' : '已隱藏'}</span>
                        </button>
                    </div>

                    <!-- Live Preview Stage -->
                    <section class="jpet-card">
                        <div class="jpet-stage-grid">
                            <div id="jpet-stage-box" class="jpet-stage-box" style="background: ${currentPet.stageBg}" title="點擊與寵物互動">
                                <div id="jpet-stage-pet" class="jpet-stage-pet jpet-motion-${currentPet.motion}">
                                    <div class="jpet-flip-layer">
                                        <div class="jpet-motion-layer">
                                            ${currentPet.renderSvg('stage')}
                                        </div>
                                    </div>
                                </div>
                            </div>
                            <div>
                                <span class="jpet-stage-badge">
                                    <i class="fa-solid fa-sparkles"></i>
                                    ${escapeHTML(currentPet.styleLabel)}
                                </span>
                                <div class="jpet-stage-name-row">
                                    <h2 class="jpet-stage-name">${escapeHTML(getDisplayName(currentPet))}</h2>
                                    <span class="jpet-stage-species">${escapeHTML(currentPet.species)}</span>
                                </div>
                                <p class="jpet-stage-tagline">${escapeHTML(currentPet.tagline)}</p>

                                <div class="jpet-level-row">
                                    <span id="jpet-lvl-label">LV.${lvl.level} ${escapeHTML(lvl.title)}</span>
                                    <span id="jpet-xp-label">${lvl.level >= 10 ? `XP ${lvl.xp} (MAX)` : `XP ${lvl.xp} / ${lvl.nextCeil}`}</span>
                                </div>
                                <div class="jpet-progress-track">
                                    <div id="jpet-lvl-fill" class="jpet-progress-fill" style="width: ${lvl.progress}%"></div>
                                </div>

                                <div class="jpet-stat-chips">
                                    <span class="jpet-stat-chip">摸摸互動<strong id="jpet-stat-pets">${stats.petsCount || 0}</strong></span>
                                    <span class="jpet-stat-chip">陪伴記帳<strong id="jpet-stat-records">${stats.recordsWitnessed || 0}</strong></span>
                                    <span class="jpet-stat-chip">已解鎖寵物<strong>${PETS.length} 隻</strong></span>
                                </div>

                                <div class="jpet-demo-bar" role="group" aria-label="動作預覽">
                                    <button type="button" class="jpet-demo-btn is-active" data-demo="idle">待機</button>
                                    <button type="button" class="jpet-demo-btn" data-demo="walking">散步</button>
                                    <button type="button" class="jpet-demo-btn" data-demo="scruffed">拎起來</button>
                                    <button type="button" class="jpet-demo-btn" data-demo="happy">開心</button>
                                    <button type="button" class="jpet-demo-btn" data-demo="sleeping">睡覺</button>
                                </div>
                            </div>
                        </div>
                    </section>

                    <!-- Pet Gallery -->
                    <section class="jpet-card">
                        <div class="jpet-sec-head">
                            <h3 class="jpet-sec-title">寵物圖鑑與風格切換</h3>
                            <span class="jpet-subtitle">${filteredPets.length} / ${PETS.length} 隻</span>
                        </div>
                        <div class="jpet-filters">
                            ${STYLES.map(
                                st => `
                                <button type="button" class="jpet-filter-pill ${activeStyleFilter === st.id ? 'is-active' : ''}" data-style="${st.id}">
                                    ${escapeHTML(st.label)}
                                </button>
                            `
                            ).join('')}
                        </div>
                        <div class="jpet-gallery">
                            ${filteredPets
                                .map(p => {
                                    const selected = p.id === settings.petId
                                    return `
                                    <button type="button" class="jpet-pet-card ${selected ? 'is-selected' : ''}" data-pet-id="${p.id}">
                                        ${selected ? '<span class="jpet-card-check">陪伴中</span>' : ''}
                                        <div class="jpet-card-preview jpet-motion-${p.motion}">
                                            ${p.renderSvg(`card-${p.id}`)}
                                        </div>
                                        <div class="jpet-card-name">${escapeHTML(p.name)}</div>
                                        <div class="jpet-card-species">${escapeHTML(p.species)}</div>
                                        <span class="jpet-card-style">${escapeHTML(p.styleLabel)}</span>
                                    </button>
                                `
                                })
                                .join('')}
                        </div>
                    </section>

                    <!-- Customization Settings -->
                    <section class="jpet-card">
                        <div class="jpet-sec-head">
                            <h3 class="jpet-sec-title">個性化設定</h3>
                        </div>
                        <div class="jpet-setting-list">
                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">寵物暱稱</div>
                                    <div class="jpet-setting-desc">留空將使用預設名稱（${escapeHTML(currentPet.name)}）</div>
                                </div>
                                <div class="jpet-input-group">
                                    <input type="text" id="jpet-nickname-input" class="jpet-text-input" maxlength="16" placeholder="${escapeHTML(currentPet.name)}" value="${escapeHTML(settings.nickname)}"/>
                                    <button type="button" id="jpet-nickname-save" class="jpet-btn jpet-btn-primary">套用</button>
                                </div>
                            </div>

                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">顯示尺寸</div>
                                    <div class="jpet-setting-desc">調整桌面寵物的大小</div>
                                </div>
                                <div class="jpet-seg" data-seg="size">
                                    ${[
                                        { val: 64, label: '小' },
                                        { val: 80, label: '中' },
                                        { val: 100, label: '大' },
                                    ]
                                        .map(
                                            opt => `
                                        <button type="button" class="jpet-seg-btn ${settings.size === opt.val ? 'is-active' : ''}" data-val="${opt.val}">${opt.label}</button>
                                    `
                                        )
                                        .join('')}
                                </div>
                            </div>

                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">自主散步</div>
                                    <div class="jpet-setting-desc">讓寵物定時在畫面上自由走動或漂浮</div>
                                </div>
                                <button type="button" class="jpet-toggle ${settings.wander ? 'is-on' : ''}" data-toggle="wander" aria-label="切換自主散步"></button>
                            </div>

                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">活躍程度</div>
                                    <div class="jpet-setting-desc">控制散步頻率與移動速度</div>
                                </div>
                                <div class="jpet-seg" data-seg="activity">
                                    ${[
                                        { val: 'calm', label: '安靜' },
                                        { val: 'normal', label: '一般' },
                                        { val: 'lively', label: '活潑' },
                                    ]
                                        .map(
                                            opt => `
                                        <button type="button" class="jpet-seg-btn ${settings.activity === opt.val ? 'is-active' : ''}" data-val="${opt.val}">${opt.label}</button>
                                    `
                                        )
                                        .join('')}
                                </div>
                            </div>

                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">互動對話方式</div>
                                    <div class="jpet-setting-desc">選擇點擊寵物時顯示氣泡或上方提示</div>
                                </div>
                                <div class="jpet-seg" data-seg="feedbackMode">
                                    ${[
                                        { val: 'bubble', label: '氣泡' },
                                        { val: 'toast', label: '提示' },
                                        { val: 'both', label: '兩者' },
                                    ]
                                        .map(
                                            opt => `
                                        <button type="button" class="jpet-seg-btn ${settings.feedbackMode === opt.val ? 'is-active' : ''}" data-val="${opt.val}">${opt.label}</button>
                                    `
                                        )
                                        .join('')}
                                </div>
                            </div>

                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">記帳即時反應</div>
                                    <div class="jpet-setting-desc">新增收支紀錄後，寵物會即時歡呼並增加親密度</div>
                                </div>
                                <button type="button" class="jpet-toggle ${settings.reactToRecords ? 'is-on' : ''}" data-toggle="reactToRecords" aria-label="切換記帳即時反應"></button>
                            </div>

                            <div class="jpet-setting-row">
                                <div>
                                    <div class="jpet-setting-label">閒置自動打瞌睡</div>
                                    <div class="jpet-setting-desc">靜止一段時間後自動進入 Zzz 睡覺模式</div>
                                </div>
                                <button type="button" class="jpet-toggle ${settings.autoSleep ? 'is-on' : ''}" data-toggle="autoSleep" aria-label="切換自動打瞌睡"></button>
                            </div>
                        </div>

                        <div class="jpet-action-bar">
                            <button type="button" id="jpet-random-btn" class="jpet-btn">
                                <i class="fa-solid fa-dice"></i>隨機召喚一隻
                            </button>
                            <button type="button" id="jpet-reset-pos-btn" class="jpet-btn">
                                <i class="fa-solid fa-location-crosshairs"></i>重設寵物位置
                            </button>
                        </div>
                    </section>
                </div>
            `

            // Bind Studio Events
            container
                .querySelector('#jpet-back-btn')
                ?.addEventListener('click', () => {
                    context.ui.navigateTo('#plugins')
                })

            container
                .querySelector('#jpet-vis-btn')
                ?.addEventListener('click', () => {
                    settings.visible = !settings.visible
                    saveSettings()
                    pet.classList.toggle('jpet-hidden', !settings.visible)
                    if (settings.visible) {
                        wakeUp()
                        scheduleWander()
                    } else {
                        clearTimeout(wanderTimer)
                    }
                    renderStudio(container)
                })

            // Stage interactive preview
            const stagePet = container.querySelector('#jpet-stage-pet')
            const setStageDemo = mode => {
                if (!stagePet) return
                stagePet.classList.remove(
                    'pet-walking',
                    'pet-scruffed',
                    'pet-happy',
                    'pet-sleeping'
                )
                if (mode !== 'idle') {
                    stagePet.classList.add(`pet-${mode}`)
                }
                container.querySelectorAll('.jpet-demo-btn').forEach(btn => {
                    btn.classList.toggle('is-active', btn.dataset.demo === mode)
                })
            }

            container
                .querySelector('#jpet-stage-box')
                ?.addEventListener('click', () => {
                    setStageDemo('happy')
                    triggerInteraction()
                    setTimeout(() => setStageDemo('idle'), 950)
                })

            container.querySelectorAll('.jpet-demo-btn').forEach(btn => {
                btn.addEventListener('click', () =>
                    setStageDemo(btn.dataset.demo)
                )
            })

            // Style filters
            container.querySelectorAll('.jpet-filter-pill').forEach(btn => {
                btn.addEventListener('click', () => {
                    activeStyleFilter = btn.dataset.style
                    renderStudio(container)
                })
            })

            // Pet gallery selection
            container.querySelectorAll('.jpet-pet-card').forEach(card => {
                card.addEventListener('click', () => {
                    selectPet(card.dataset.petId, true)
                })
            })

            // Nickname save
            const saveNickname = () => {
                const input = container.querySelector('#jpet-nickname-input')
                if (!input) return
                settings.nickname = input.value.trim().slice(0, 16)
                saveSettings()
                context.ui.showToast(
                    `已將寵物暱稱設為「${getDisplayName()}」`,
                    'success'
                )
                renderStudio(container)
            }
            container
                .querySelector('#jpet-nickname-save')
                ?.addEventListener('click', saveNickname)
            container
                .querySelector('#jpet-nickname-input')
                ?.addEventListener('keydown', e => {
                    if (e.key === 'Enter') saveNickname()
                })

            // Segmented controls
            container.querySelectorAll('.jpet-seg').forEach(seg => {
                const key = seg.dataset.seg
                seg.querySelectorAll('.jpet-seg-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const raw = btn.dataset.val
                        settings[key] = key === 'size' ? Number(raw) : raw
                        saveSettings()
                        if (key === 'size') {
                            pet.style.width = `${settings.size}px`
                            pet.style.height = `${settings.size}px`
                            handleResize()
                        }
                        if (key === 'activity') {
                            scheduleWander()
                        }
                        renderStudio(container)
                    })
                })
            })

            // Toggle switches
            container.querySelectorAll('.jpet-toggle').forEach(btn => {
                btn.addEventListener('click', () => {
                    const key = btn.dataset.toggle
                    settings[key] = !settings[key]
                    saveSettings()
                    if (key === 'wander') {
                        if (settings.wander) {
                            scheduleWander()
                        } else {
                            clearTimeout(wanderTimer)
                            pet.classList.remove('pet-walking')
                            if (currentState === 'walking')
                                currentState = 'idle'
                        }
                    }
                    if (key === 'autoSleep') {
                        if (!settings.autoSleep) wakeUp()
                        else resetSleepTimer()
                    }
                    renderStudio(container)
                })
            })

            // Random pet & Reset position
            container
                .querySelector('#jpet-random-btn')
                ?.addEventListener('click', () => {
                    const others = PETS.filter(p => p.id !== settings.petId)
                    const pick =
                        others[Math.floor(Math.random() * others.length)] ||
                        PETS[0]
                    selectPet(pick.id, true)
                })

            container
                .querySelector('#jpet-reset-pos-btn')
                ?.addEventListener('click', () => {
                    const target = clampPosition(
                        window.innerWidth - settings.size - 20,
                        window.innerHeight - settings.size - 96
                    )
                    pet.style.transition = 'left 0.3s ease, top 0.3s ease'
                    pet.style.left = `${target.x}px`
                    pet.style.top = `${target.y}px`
                    savePosition(target.x, target.y)
                    if (!settings.visible) {
                        settings.visible = true
                        saveSettings()
                        pet.classList.remove('jpet-hidden')
                        renderStudio(container)
                    }
                    context.ui.showToast('已將寵物召回右下角！', 'success')
                })
        }

        context.ui.registerPage('pet', '桌面寵物小屋', container =>
            renderStudio(container)
        )

        // ==================== 啟動循環與清理函式 ====================
        scheduleWander()
        resetSleepTimer()

        this._cleanup = () => {
            clearTimeout(wanderTimer)
            clearTimeout(sleepTimer)
            clearTimeout(happyTimer)
            clearTimeout(bubbleTimer)
            unbindDragListeners()
            document.removeEventListener('click', handleOutsideClick)
            window.removeEventListener('resize', handleResize)
            context.events.off('onRecordSaveAfter', onRecordSaved)
            studioContainer = null
            pet.remove()
            const styleEl = document.getElementById('pet-plugin-styles')
            if (styleEl) styleEl.remove()
        }

        console.log('Smart Pet v2.0 initialized')
    },

    destroy() {
        if (typeof this._cleanup === 'function') {
            this._cleanup()
            this._cleanup = null
        }
    },
}
