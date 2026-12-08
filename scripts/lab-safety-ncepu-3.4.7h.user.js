// ==UserScript==
// @name         实验室安全一键速刷（华北电力大学）
// @namespace    local.labsafety.speedrun.ncepu
// @version      3.4.7h
// @description  实验室安全学习辅助：课程视频连续播放、一键批量完成所有视频弹窗题目、错题一键自动纠正；考试支持批量作答及交卷。
// @author       吃吃饭
// @license      proprietary
// @match        *://ncepu.jcedutec.cn/*
// @include      *://ncepu.jcedutec.cn:8802/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        unsafeWindow
// @connect      api.labsafetyt300.ltd
// @tag          华北电力大学
// @tag          实验室安全
// @tag          学习辅助
// @tag          课程助手
// @antifeature  payment
// @run-at       document-end
// ==/UserScript==

/*
 * ============================================================
 * v3.3.0（2026-11-10）
 * · 倍速滑块轨道在 2x–3x 段染色为绿色，标出推荐区间（端点按 min=1/max=6 线性折算：
 *   20%–40%）。绿色段本身即标记，不新增任何控件。
 * · 滑块加悬停提示「高倍速会漏进度，推荐使用建议区间内的倍速数值」，提示框跟随
 *   滑块位置弹出（沿用面板统一的动态 tooltip）。
 * · 染色区间来自实测：3x 以内平台收到的进度点连续；4x 以上会跳号，中途一断，
 *   最后一次上报值就成了最终进度（卡在 86% 这类数字）。
 * · 面板 SCRIPT_INFO.version 与头部 @version 对齐（此前一直停在 3.2.3）。
 * ============================================================
 */

/*
 * v3.2.3（2026-11-08）
 * · 商品价格、额度、有效期与介绍接入服务端热加载。
 * · 价格说明和计费说明支持在线更新，保留五折商品说明。
 * · 优先显示缓存并在后台刷新商品内容。
 * · 修复界面状态刷新误弹授权错误；仅在尝试调用时显示对应提示。
 * · 修复全屏错误提示被主面板遮挡。
 * · 统一脚本头部与面板版本为 3.2.3。
 */

/*
 * ============================================================
 * v2.8.5（2026-11-05）
 *   · 修「刷新/重载后复习模式整个哑掉：视频题弹窗不答、不关、不跳过」。
 *     实测（3/3 复现）：页面重载后首屏 reviewCheck 只等 800ms 就开始取课程树，
 *     而选中项要 3.7~4.9s 才出现 ⇒ 永远拿到空列表并直接 return。
 *     连锁：reviewCourseId 一直是空 → VideoApiAnswer.enabled() 恒 false，
 *     且 reviewMode 为真把 QuestionProcessor 兜底也挡住 ⇒ 两条分支都不进。
 *     ⇒ ① reviewCheck 首屏改为轮询等待（≤10s）直到拿到选中项与课程列表；
 *       ② enabled() 在「复习模式但尚未绑定复习课程」时仍允许兜底作答；
 *       ③ 课程树按标题去重（平台会下发两条同 key 的重复节点，
 *          会让「下一节」指向同一个节点 ⇒ 切了等于原地重播）；
 *       ④ 补 URL 变化监听：站内切课程若走前端路由（不整页重载），init 不会再跑，
 *          reviewCheck 一次都不触发 ⇒「复习模式: 开，但什么都不做」。同时给
 *          reviewCheck 加重入锁，避免路由触发与 _gotoNode 内调用叠成两条循环。
 *   注：复习模式本身没有「自动启用」功能，只有 GM 记住上次开关（默认 false）。
 * ============================================================
 */

/*
 * ============================================================
 * v2.8.4（2026-11-05）
 *   · 修「复习模式开着，但初次进页面不复习，要手动开关一次才动」。
 *     根因：initAutoPlay 是复习检测（reviewCheck）的唯一入口，而它的调用条件是
 *     「视频自动播放」开关；开关为 false 时整条复习链路根本不启动。
 *     ⇒ 开启复习模式即自动打开「视频自动播放」（开关处 + init 各兜一次，
 *       后者用于历史 GM 里已存 false 的老用户）。复习检测失败仍不重试，另议。
 * ============================================================
 */

/*
 * ============================================================
 * v2.8.3（2026-11-04）
 *   · 修「换账号后刷新，弹提示说卡密已绑定其他账号」的迷惑现象。
 *     根因：cardKey / authStatus 是浏览器级持久化，不带账号维度；
 *     换账号登录后刷新，面板仍显示上一账号那张卡的「已激活 + 余额」，
 *     答题时服务端按卡密绑定账号校验，直接回 ACCOUNT_MISMATCH。
 *   · 新增 AuthService.accountMismatch()：对比「卡密绑定账号」与
 *     「页面当前登录账号」，两者都有值且不同才算冲突（额度型 / 缓存缺
 *     account_id / 未取到登录账号时不误判）。
 *   · 面板授权区：冲突时显示「● 已绑定其他账号」及两边账号，不再显示
 *     绿色的「已激活」与旧卡余额。
 *   · ensureReady：冲突时就地拦住，不发请求，提示语写明该登录哪个账号。
 *   · 修「展开课程树」口径下的课程清单只算到第一章：_getAllLessons() 原先
 *     把第一个顶层 li 一律当根，而课程学习页的 13 个章本身就是顶层 li，
 *     实测只取到第 1 章的 6 节（全树 121 节）⇒ 复习模式走完第一章就报
 *     「全部完成」。现按「顶层只有一个 li 且它的孩子自己还有孩子」判定为根，
 *     两页取值均正确（courseDetail 121 节 / myCourse 13 章，均在真实页面实测）。
 *   · 正常刷课的章节衔接不走这条路径，行为不变；ChapterExpander 未改动
 *     （实测两页的章节点本就是展开态，它无事可做，日志也不会出现）。
 * ============================================================
 */

/*
 * ============================================================
 * v2.8.2（2026-11-04）
 *   · 补 @homepageURL / @updateURL / @downloadURL 指向脚本页与安装地址，
 *     装进 Tampermonkey 的用户也能自动跟进更新；功能不变。
 * ============================================================
 */

/*
 * ============================================================
 * v2.8.1（2026-11-04）
 *   · 上架分发适配：头部加 @antifeature payment 与四条 @tag，
 *     支持渠道改为 QQ 临时会话（原来指私有仓库，对外是死链）。
 *   · @description 如实写明考试面板会一键自动作答并自动交卷。
 * ============================================================
 */

/*
 * ============================================================
 * v2.8.0（2026-11-04）
 *   · 课程树导航重写：由「只点下一节」的扁平写法换成「章 / 节 / 知识点」
 *     三层识别 + 范围感知的 getNextCourse，翻章不再点错层级。
 *   · 常规模式改为三段式、不设跳过判据：章内切下一节 → 本章末且未展开
 *     课程树则提示「当前章节已刷完」并停 → 本章末且已展开则直接接下一章；
 *     到树末提示「全部课程已刷完」。不再因为「没学完」中断脚本。
 *   · 复习模式语义不变，判据仍只在 reviewCheck；顺带修掉树选中节点误命中
 *     根节点、导致当前章节状态判错的问题。
 *   · 新增整屏提示组件 showBigNotice：只保留完成提示，去掉黄色警告。
 *   · 商品由 5 档精简为 2 档：尝鲜 3.90（80 算力）与账号型 10.00
 *     （1420 算力 / 约 747 道 / 10 天）。购买链接继续由服务端热加载。
 *   · 链接配置缓存加结构版本号：档位键集一变即作废旧缓存，避免老缓存
 *     里缺 account 键而被误降级成「QQ 私聊购买」。
 *   · 头壳与本体版本号统一（此前分别是 2.6.4 与 2.7.0）。
 * ============================================================
 */

/*
 * ============================================================
 * v2.7.0（2026-10-24）
 *   · 发卡平台由卡掌柜（ekaboss，域名已失效）切换到酷发卡（kufaka）。
 *   · 购买链接改为「热加载」：面板创建时向授权服务 GET /api/shop-config 拉一份
 *     商品链接配置（12h 本地缓存、2s 超时），换发卡站只改服务器上的 JSON，
 *     不必重新混淆发版；拉不到自动回落脚本内置链接。
 *   · 保底：服务端标 manual 或某档链接为空时，按钮降级为「QQ 私聊购买」，
 *     跳 QQ 临时会话做人工发卡。
 * ============================================================
 */

/*
 * ============================================================
 * v2.6.1（2026-10-12）
 *   · 修复面板玻璃描边与圆角错位。
 *   · 考试相关开关每次加载默认关闭。
 * ============================================================
 */

/*
 * ============================================================
 * v2.5.22（2026-10-08）
 *   · 修复高级UI（玻璃态）四角「双圆角」瑕疵：面板 ::before 描边环原写死
 *     border-radius:20px，而玻璃态面板本体被改成 16px，两者错位 ⇒ 四角露出
 *     两层弧线。现将圆角收敛为单一 CSS 变量 --panel-radius，描边环跟随面板，
 *     四角弧线完全重合。
 * ============================================================
 */

/*
 * ============================================================
 * v2.5.21（2026-10-08）
 *   · 「开始考试」与「自动提交」改为会话态：默认均关闭，且不再写盘
 *     ⇒ 刷新页面后一律回到初始态，不继承上一轮的开启状态。
 *   · 新增 SESSION_CONFIG 收敛这两个键的初始值（单一来源）。
 *   · 其余行为不变。
 * ============================================================
 */

(function() {
    'use strict';

    // ============================ 核心配置 ============================
    const SCRIPT_INFO = {
        name: '实验室安全课程AI答题助手（优化合并版）',
        version: '3.4.7h',
        author: '智能学习助手'
    };

    // ============================ 售卖链接：热加载 + 兜底 ============================
    // 【2.7.0】购买链接不再写死在源码里。脚本是混淆后发到 GitHub 的静态文件，换发卡平台 /
    // 改商品链接若写死在源码，每次都得重新混淆发版；改成「面板创建时向授权服务拉一份配置」，
    // 服务器上那个 JSON 改完即生效，不用重新发版。
    //
    // 硬约束（沿用 2026-10-13 定下的低侵入原则）：
    //   · 只在面板创建时拉一次，12h 内复用本地缓存 —— 不参与答题主链路，不影响计费与授权；
    //   · 2s 超时，失败静默回落内置兜底链接，绝不阻塞 UI、绝不弹错误；
    //   · 拿不到链接 / 服务端标 manual => 按钮自动降级为「QQ 私聊购买」（人肉发卡兜底）。
    const SHOP_CONFIG_PATH = '/api/shop-config';
    const SHOP_CONFIG_CACHE_KEY = 'shopConfigCache';   // GM 存储键：{ v: 结构版本, at: 时间戳, data: 配置 }
    const SHOP_CONFIG_TTL = 12 * 60 * 60 * 1000;       // 本地缓存有效期（12 小时）
    // 【缓存结构版本】档位键集（SHOP_FALLBACK.links 的 key）一旦增删就必须 +1：
    // 旧缓存在 12h 内不会重拉，若键集已变（如新增 account），旧缓存会让新档位被判"无链接"
    // 而错误降级成「QQ 私聊购买」。版本不符 ⇒ 直接丢弃缓存重新拉。
    const SHOP_SCHEMA = 3;
    const SHOP_CONFIG_TIMEOUT = 2000;                  // 拉取超时（毫秒）：宁可回落兜底也不卡面板

    // 内置兜底：服务端拉不到时用（= 发版当时的酷发卡链接，改动见线上 shop_config.json）
    const SHOP_FALLBACK = {
        manual: false,
        fallbackQQ: '746957502',
        links: {
            shop:    'https://www.kufaka.com/item/y4agq1',   // 「购买卡密」按钮：跳最低档商品页
            trial:   'https://www.kufaka.com/item/y4agq1',   // 尝鲜 80 算力
            account: 'https://www.kufaka.com/item/2nu65k'    // 账号型 1420 算力（2026-11-14 商品重建，旧码 ad6woe 已失效）
        }
    };

    // 人肉发卡兜底：跳 QQ 临时会话（不装 QQ 也可以走网页版）
    function qqBuyUrl(qq) {
        const uin = encodeURIComponent(String(qq || SHOP_FALLBACK.fallbackQQ));
        return 'https://wpa.qq.com/msgrd?v=3&uin=' + uin + '&site=qq&menu=yes';
    }

    const ShopConfig = {
        data: null,        // 当前生效配置：{ manual, fallbackQQ, links: {...} }
        inflight: null,    // 进行中的请求 Promise（防重复拉）
        // 取某一档的购买链接；空值统一返回 QQ 临时会话，保证按钮永远可点、不会死链
        linkFor: function(key) {
            const d = this.data || SHOP_FALLBACK;
            if (d.manual) return qqBuyUrl(d.fallbackQQ);
            const url = ((d.links || {})[key] || '').trim();
            return url || qqBuyUrl(d.fallbackQQ);
        },
        // 该档是否走了「人工发卡」兜底
        isManual: function(key) {
            const d = this.data || SHOP_FALLBACK;
            if (d.manual) return true;
            return !(((d.links || {})[key] || '').trim());
        },
        // 购买按钮文案：正常档「点击购买 ¥x」；降级后「QQ 私聊购买 ¥x」
        buttonText: function(key, price) {
            return (this.isManual(key) ? 'QQ 私聊购买 ' : '点击购买 ') + (price || '');
        },
        // 应用一份配置。字段做白名单校验：只认 http(s) 链接、只认 5~12 位数字 QQ，
        // 防止服务端配置被污染后把按钮改成 javascript: 之类。
        // 另有「脏响应护栏」：既没明确 manual=true、又一个有效链接都没有 ⇒ 拒绝采纳。
        // （典型场景：接口还没部署时服务端回 {"detail":"Not Found"}，不能让它把兜底链接冲掉）
        apply: function(raw) {
            if (!raw || typeof raw !== 'object') return false;
            const safeUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u.trim())) ? u.trim() : '';
            const src = (raw.links && typeof raw.links === 'object') ? raw.links : {};
            const links = {};
            [...Object.keys(SHOP_FALLBACK.links),'quota1','quota2'].forEach((k) => { links[k] = safeUrl(src[k]); });
            const manual = raw.manual === true;
            if (!manual && !Object.keys(links).some((k) => links[k])) return false;
            const qq = String(raw.fallbackQQ || '');
            this.data = {
                manual: manual,
                fallbackQQ: /^\d{5,12}$/.test(qq) ? qq : SHOP_FALLBACK.fallbackQQ,
                links: links,
                visibleProducts: Array.isArray(raw.visibleProducts)?[...new Set(raw.visibleProducts)].filter(k=>['trial','account','quota1','quota2'].includes(k)):[],
                tabCount: Number.isInteger(raw.tabCount)?Math.min(4,Math.max(1,raw.tabCount)):4,
                products: Array.isArray(raw.products) ? raw.products.filter(p=>p&&['trial','account','quota1','quota2'].includes(p.key)).map(p=>Object.fromEntries(['key','shortName','name','badge','type','price','power','questions','validity','unitCost','fit','desc'].filter(k=>typeof p[k]==='string'&&p[k].length<=2000).map(k=>[k,p[k]]))) : [],
                priceNote: typeof raw.priceNote==='string'&&raw.priceNote.length<=12000?raw.priceNote:null,
                feeNote: typeof raw.feeNote==='string'&&raw.feeNote.length<=12000?raw.feeNote:null
            };
            return true;
        },
        // 生效后原地刷新已渲染的 DOM（面板不重建，只改 href 与文案）
        refreshUI: function() {
            const products=this.data?.products||[];
            const selected=(this.data?.visibleProducts||[]).filter(k=>products.some(p=>p.key===k));
            const keys=selected.length?selected:products.length?products.slice(0,this.data.tabCount).map(p=>p.key):['trial','account'];
            const buttons=[...document.querySelectorAll('#ai-helper-panel .intro-sub-tab')];
            for(const b of buttons){
                const i=keys.indexOf(b.dataset.goods),c=document.querySelector('#ai-helper-panel .intro-sub-content[data-goods='+b.dataset.goods+']');
                for(const el of [b,c])if(el){el.style.display=i<0?'none':'';el.style.order=i;}
            }
            document.querySelectorAll('#ai-helper-panel .intro-price-btn').forEach((a) => {
                const key = a.dataset.goods;
                if (!key) return;
                const base = (typeof GOODS_INTRO !== 'undefined' ? GOODS_INTRO : []).find((x) => x.key === key);
                const g = {...base,...((this.data?.products||[]).find(p=>p.key===key)||{})};
                const content=document.querySelector('#ai-helper-panel .intro-sub-content[data-goods='+key+']');
                if(g&&content){
                    const set=(selector,text)=>{const el=content.querySelector(selector);if(el)el.textContent=text;};
                    set('.intro-goods-name',g.name);set('.intro-badge',g.badge);set('.intro-fit',g.fit);set('.intro-desc',g.desc);
                    const values=[g.type,g.power,g.questions,g.validity,g.unitCost];content.querySelectorAll('table tr').forEach((row,i)=>{if(row.cells[1]&&values[i]!=null)row.cells[1].textContent=values[i];});
                    const tab=document.querySelector('#ai-helper-panel .intro-sub-tab[data-goods='+key+']');if(tab)tab.textContent=g.shortName;
                }
                a.href = this.linkFor(key);
                a.textContent = this.buttonText(key, g ? g.price : '');
            });
            const active=buttons.find(b=>b.classList.contains('active')&&keys.includes(b.dataset.goods));
            (active||buttons.find(b=>b.dataset.goods===keys[0]))?.click();
            for(const [name,value] of [['price',this.data?.priceNote],['fee',this.data?.feeNote]]){
                const el=document.querySelector('#ai-helper-panel .price-note-body[data-note='+name+']');
                if(el&&value!==null&&value!==undefined){el.textContent=value;el.style.whiteSpace='pre-line';}
            }
        },
        // 缓存立即显示，每次加载面板仍后台取最新公开配置。

        load: function() {
            if (this.inflight) return this.inflight;
            let cached=false;
            // ① 缓存只用于立即显示，不阻止后台刷新。
            try {
                const raw = GM_getValue(SHOP_CONFIG_CACHE_KEY, '');
                if (raw) {
                    const c = JSON.parse(raw);
                    if (c && c.v === SHOP_SCHEMA && c.data && (Date.now() - (c.at || 0)) < SHOP_CONFIG_TTL && this.apply(c.data)) {
                        this.refreshUI();
                        cached=true;
                    }
                }
            } catch (e) { /* 缓存损坏：当作没有，继续走远程 */ }
            // ② 内置兜底先顶上，UI 立刻可用（不会出现空 href 的死按钮）
            if(!cached)this.apply(SHOP_FALLBACK);
            this.refreshUI();
            // ③ 后台拉远程配置，失败/超时一律静默保持兜底
            const base = String(currentConfig.authServerUrl || '').replace(/\/+$/, '');
            if (!base) return Promise.resolve(this.data);
            this.inflight = new Promise((resolve) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: base + SHOP_CONFIG_PATH,
                    timeout: SHOP_CONFIG_TIMEOUT,
                    onload: (res) => {
                        try {
                            const j = JSON.parse(res.responseText);
                            // 兼容两种返回：裸对象 或 { success, data:{...} }
                            const payload = (j && j.data && typeof j.data === 'object') ? j.data : j;
                            if (this.apply(payload)) {
                                try { GM_setValue(SHOP_CONFIG_CACHE_KEY, JSON.stringify({ v: SHOP_SCHEMA, at: Date.now(), data: payload })); } catch (e) {}
                                this.refreshUI();
                            }
                        } catch (e) { /* 脏响应：保持兜底 */ }
                        resolve(this.data);
                    },
                    onerror: () => resolve(this.data),
                    ontimeout: () => resolve(this.data)
                });
            }).then((d) => { this.inflight = null; return d; });
            return this.inflight;
        }
    };

    // 自定义提示词长度上限（防单次 AI 消耗暴涨；错题数据注入不在此限）
    const PROMPT_MAX_LEN = 2000;
    // 考试批量答题：滑块边界（单轮题数 / 单次提交轮数）
    // 上界的工程依据：单轮题数过大 -> 单次响应变长、JSON 截断风险上升；
    //                单次提交轮数过大 -> 同瞬间并发请求数上升，服务端限流/超时概率上升。
    const EXAM_BATCH_SIZE_MIN = 1;
    const EXAM_BATCH_SIZE_MAX = 20;
    const EXAM_CONCURRENCY_MIN = 1;
    const EXAM_CONCURRENCY_MAX = 8;
    // 【2.5.14】这三个默认值同时也是「一键完成」的预设：预设值 / 输入框留空时的回落值 / 界面上写的
    // 预设文案，全部由它们派生，不再在别处手写数字 —— 改这一处，三处同步。
    const EXAM_BATCH_SIZE_DEFAULT = 10;
    const EXAM_CONCURRENCY_DEFAULT = 2;
    // 单批请求失败的重试：网络类错误（连不上/超时/响应解析失败/限流）重发整批
    // 3 次尝试 = 首次 + 2 次重试，退避 2s / 4s；不可重试的错误（余额/卡密/拦截）不浪费额度
    const EXAM_RETRY_ATTEMPTS = 3;
    const EXAM_RETRY_BASE_DELAY = 2000;
    // 【2.5.9】「等待超时」滑块边界（秒）：单批请求最多等多久，超时即判定该批失败、不重发
    // 下界依据：服务端构建 10 题批量的响应一般要十几秒，30 秒留足余量；
    // 上界依据：考试限时 60 分钟，单批等 180 秒已属极端，再长会侵蚀后面的答题与补救时间。
    // 默认 70 = 2.5.9 之前的硬编码值，直接可用。
    const EXAM_TIMEOUT_MIN = 30;
    const EXAM_TIMEOUT_MAX = 180;
    const EXAM_TIMEOUT_STEP = 10;
    const EXAM_TIMEOUT_DEFAULT = 70;
    // 非考试路径（视频答题等）的答题请求超时，维持原值不动
    const AUTH_ANSWER_TIMEOUT_MS = 70000;
    // 批量答题：一次问整节课的题（AI 侧是一整批），给足时间；命中题库时秒回
    const AUTH_BATCH_TIMEOUT_MS = 120000;
    // 【2.5.7】调度三件套（全自动、无 UI）
    // 1) 令牌桶：全池任意两次请求至少间隔 250ms，避免并发 N 时"同一瞬间打出 N 个请求"被限流
    const EXAM_MIN_REQUEST_INTERVAL = 250;
    // 2) 退避抖动：等待 = BASE × 2^(k-1) × (1 - JITTER + rand()×2×JITTER)，默认 0.5 ⇒ 0.5~1.5 倍
    //    目的：多个 worker 同时失败时错开重发，避免又在同一毫秒一起撞上去
    const EXAM_JITTER = 0.5;
    // 3) 自适应降级：滑块给的是上限，有效并发随窗口失败率浮动
    const EXAM_ADAPT_WINDOW = 4;          // 滑动观察窗口（批）
    const EXAM_ADAPT_FAIL_RATIO = 0.5;    // 窗口失败率超过它 ⇒ 有效并发降到 1
    const EXAM_ADAPT_RECOVER_STREAK = 3;  // 连续成功这么多批 ⇒ 有效并发 +1（可回升到滑块上限）
    // 轻量熔断：连续这么多批"网络类"失败 ⇒ 停手报错（不做冷却/探测/半开）
    // 只对网络类生效：余额不足/上游欠费类本就不重试，一批失败即返回，谈不上"连环白等"
    const EXAM_BREAKER_FAILS = 3;
    const EXAM_NET_CODES = ['NETWORK_ERROR', 'TIMEOUT'];
    // 取值端唯一夹紧入口：非数字/越界/小数 一律拉回合法整数区间
    // 【2.5.12】输入框被清空时 value 是空串，Number('') === 0 会绕过"非数字回落默认值"的本意
    //           ⇒ 空值单独判一次，回落默认值（而非下界 1）
    function isExamBlank(value) {
        return value === '' || value === null || value === undefined;
    }
    function clampExamBatchSize(value) {
        if (isExamBlank(value)) return EXAM_BATCH_SIZE_DEFAULT;
        const n = Math.round(Number(value));
        if (!Number.isFinite(n)) return EXAM_BATCH_SIZE_DEFAULT;
        return Math.min(EXAM_BATCH_SIZE_MAX, Math.max(EXAM_BATCH_SIZE_MIN, n));
    }
    function clampExamConcurrency(value) {
        if (isExamBlank(value)) return EXAM_CONCURRENCY_DEFAULT;
        const n = Math.round(Number(value));
        if (!Number.isFinite(n)) return EXAM_CONCURRENCY_DEFAULT;
        return Math.min(EXAM_CONCURRENCY_MAX, Math.max(EXAM_CONCURRENCY_MIN, n));
    }
    // 等待超时（秒）：越界按边界夹紧，非数字回落默认值；再按步长对齐（10 秒一档）
    function clampExamRequestTimeout(value) {
        if (isExamBlank(value)) return EXAM_TIMEOUT_DEFAULT;
        const n = Math.round(Number(value));
        if (!Number.isFinite(n)) return EXAM_TIMEOUT_DEFAULT;
        const clamped = Math.min(EXAM_TIMEOUT_MAX, Math.max(EXAM_TIMEOUT_MIN, n));
        return EXAM_TIMEOUT_MIN + Math.round((clamped - EXAM_TIMEOUT_MIN) / EXAM_TIMEOUT_STEP) * EXAM_TIMEOUT_STEP;
    }

    // 【2.5.21】会话态配置：不进 GM 存储、不跨刷新存活。
    // 需求：刷新后「开始考试」「自动提交」一律回到初始态（关），上一轮的开启状态不残留。
    // 实现：这两个键不再走 GM_getValue/GM_setValue，只改内存 currentConfig —— 与
    //       「一键完成」的一次性语义也更贴：那是本场动作，不该变成常驻设置。
    const SESSION_CONFIG = {
        examEnabled: false,      // 开始考试：默认关闭（真值每轮重置）
        examAutoSubmit: false    // 自动提交：默认关闭（真值每轮重置）
    };

    const DEFAULT_CONFIG = {
        // 【3.1.0 开关精简】「自动答题」「自动检测答题」「手动作答模式」三个开关已删除：
        // 全课答题恒跑（页面加载自动 + 一键按钮），弹窗观察器恒活，手动作答链路已删。
        // GM 残留值一律不读，防止老配置复活死链路。
        aiAnswerEnabled: true,
        autoAnswer: true,
        // 「答题后自动提交」是真闸门：关 = 流水线只答题不 POST（提交条停），默认开
        autoSubmit: GM_getValue('autoSubmit', true),
        randomAnswer: GM_getValue('randomAnswer', true),
        matchRate: GM_getValue('matchRate', 0.6),
        deepseekModel: GM_getValue('deepseekModel', 'deepseek-chat'),
        deepseekTemperature: GM_getValue('deepseekTemperature', 0.1),
        // 授权系统：AI 走服务端代理后，不再使用自填 key
        // 【正式】公网授权服务固定域名
        authServerUrl: 'https://api.labsafetyt300.ltd', // GM 开发版连接现有服务端。
        cardKey: GM_getValue('cardKey', ''),
        authStatus: GM_getValue('authStatus', '{}'),  // 本地缓存卡密状态
        videoSpeed: clampVideoSpeed(GM_getValue('videoSpeed', 2.0)),
        debugMode: GM_getValue('debugMode', true),
        // 章节展开 + 视频自动切换配置
        expandChapters: GM_getValue('expandChapters', true),
        autoPlayVideo: GM_getValue('autoPlayVideo', true),
        autoSwitchVideo: GM_getValue('autoSwitchVideo', true),
        videoAnswerMode: GM_getValue('videoAnswerMode', 'api-ai'),
        // 【3.0】接管式答题窗口：显示开关 + 手动模式（手动 = 不自动答、不自动切课，只手填后点提交）
        answerWindowOn: GM_getValue('answerWindowOn', true),
        manualAnswer: false,   // 【3.1.0】手动作答已删除，恒 false
        // 【1.2.2 同步 · 2026-11-05】已答跳过：提交成功的题号落盘，下次进同一节不再重复提交。
        // 关掉它就是老行为（每次进节全量重发），只在需要「用新题库覆盖旧答案」时才关。
        skipAnswered: GM_getValue('skipAnswered', true),
        // 【1.2.2 同步 · 2026-11-05 实测】提交节奏：平台是滑动窗口配额（≈3 次/10 秒），
        // 同一题连发到第 4 次必被拦；换不同题实测 1200/2500/3000ms 仍会拦，3500ms 全程不撞。
        submitGap: GM_getValue('submitGap', 3500),
        // 撞限流后的重试：3 次，退避 3/6/9 秒（实测限流后约 6 秒恢复）
        submitRetry: GM_getValue('submitRetry', 3),
        chapterExpandDelay: GM_getValue('chapterExpandDelay', 500),
        videoLoadDelay: GM_getValue('videoLoadDelay', 2000),
        // 考试模式配置
        // 【2.5.21】这两项已改为会话态（见 SESSION_CONFIG），默认均为关闭且刷新不保留
        examEnabled: SESSION_CONFIG.examEnabled,
        // examAutoAdvance：面板开关已移除（2.5.5，批量流程一次性填全部题、无需翻题）。
        // 仍保留读取：文件内已停用的旧单题流程（ExamProcessor）会引用它，避免隐式 undefined。
        examAutoAdvance: GM_getValue('examAutoAdvance', true),
        examAutoSubmit: SESSION_CONFIG.examAutoSubmit,
        examAdvanceDelay: GM_getValue('examAdvanceDelay', 800),
        // 考试批量答题：两个滑块（读取即夹紧，越界存储值不会漏到请求端）
        examBatchSize: clampExamBatchSize(GM_getValue('examBatchSize', EXAM_BATCH_SIZE_DEFAULT)),
        examConcurrency: clampExamConcurrency(GM_getValue('examConcurrency', EXAM_CONCURRENCY_DEFAULT)),
        // 【2.5.9】「等待超时」滑块（秒）：超时即报错、不拆批、不原样重发（读取即夹紧）
        examRequestTimeout: clampExamRequestTimeout(GM_getValue('examRequestTimeout', EXAM_TIMEOUT_DEFAULT)),
        // 开发者模式
        logDetail: GM_getValue('logDetail', false),  // false=精简 true=详细(含AI对话)
        customPrompt: GM_getValue('customPrompt', ''),  // 统一自定义System提示词（所有题型通用）
        customUserPrompt: GM_getValue('customUserPrompt', ''),  // 自定义User提示词（可选）
        // 复习模式
        // 【3.1.0】复习模式已随「一键完成课程中所有题目」移除：按钮删了、入口没了。
        // 此键写死 false（不读 GM），老用户残留的 true 不会 resurrect 旧链路；
        // VideoController 里的 reviewMode 分支因此全部走 false 路径，属休眠代码。
        reviewMode: false,
        reviewData: GM_getValue('reviewData', '{}'),  // JSON: { 章节名: { 题目: 答案 } }
        glassBlur: GM_getValue('glassBlur', GM_getValue('advancedUI', true)),  // 默认采用当前高级 UI 外观
        glassBlurAmount: GM_getValue('glassBlurAmount', 28),
        panelOpacity: GM_getValue('panelOpacity', 100),
        depthStrength: GM_getValue('depthStrength', 100),
        tabAnimEnabled: GM_getValue('tabAnimEnabled', true),  // 默认采用当前动画设置
        tabRubberBand: GM_getValue('tabRubberBand', 80),  // Tab 拖拽弹力（越界可拉伸距离 px），0=硬边界；预设 80
        tabSpringMode: GM_getValue('tabSpringMode', 'manual'),  // 弹性模式：auto=物理联动（远=慢） manual=独立调节；预设 manual
        tabSpringK: GM_getValue('tabSpringK', 0.09),  // 独立模式下的弹簧软硬 K（每帧逼近比例 0.02~1，越小越软越慢）；预设 0.09
        // 趣味物理：默认全开（首次安装即有完整彩蛋体验）；关掉后可分别恢复经典手感
        funJelly: GM_getValue('funJelly', true),        // 按钮果冻按压
        funJellySwitch: GM_getValue('funJellySwitch', true), // 开关液态小球
        funInertia: GM_getValue('funInertia', false),    // 默认采用当前关闭状态
        funParticles: GM_getValue('funParticles', false), // 默认采用当前关闭状态
        // 【2.5.21】水球彩蛋默认关闭：长按标题栏 880ms 误触概率高，且进入后是整块面板形变，
        // 非预期触发会让人以为面板坏了。仍可在「开发者面板」里手动开。
        funWaterBall: GM_getValue('funWaterBall', false),
    };

    let currentConfig = {...DEFAULT_CONFIG};
    // 复习模式本地错题库匹配阈值：基于中文题干的编辑距离比率，0.8 大约容许 20 字里错 4 字；
    // 低于 0.7 会把「下列说法正确的是」这类近似题混起来，故取 0.8 兼顾容错与区分度。
    const LOCAL_ANSWER_MATCH_THRESHOLD = 0.8;
    // 复习模式本地题库解析缓存：以 reviewData 原始字符串为 key，未变则复用索引，避免每题全量重解析
    let _reviewDataCacheKey = null;
    let _reviewDataCache = null;
    let isAnswering = false;
    let authStatusRequest = null;
    let popupObserver = null;
    let popupPollingId = null;
    let lastQuestionText = '';  // 用于判断复用容器内题目是否更新
    let chapterObserver = null;
    let chapterExpandPending = false;
    let videoEndListenerAttached = false;
    let examProcessing = false;  // 考试处理中标记
    let engineStarted = false;   // 引擎是否已开跑（startEngine 幂等标记）

    // ============================ 注入高级样式 ============================
    GM_addStyle(`
        #ai-helper-panel, #dev-panel {
            --panel-transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1), height 0.35s cubic-bezier(0.22, 1, 0.36, 1), padding 0.35s ease, transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, background 0.35s ease, border-color 0.35s ease, border-radius 0.3s ease, box-shadow 0.35s ease, backdrop-filter 0.35s ease, -webkit-backdrop-filter 0.35s ease;
            /* 【2.5.22】面板圆角唯一真源：::before 描边环必须跟随它，否则高级UI(16px)下
               描边环仍用 20px，四角露出双层弧线（双圆角瑕疵）。 */
            --panel-radius: 20px;
        }
        #ai-helper-panel {
            position: fixed;
            top: 120px;
            right: 20px;
            width: 340px;
            background: #fff;
            border-radius: var(--panel-radius, 20px);
            padding: 20px;
            z-index: 9999999;
            font-size: 14px;
            user-select: none;
            /* 收起/展开只动视觉层（transform/opacity），不动布局 → tab 平移读数永远稳定 */
            transition: var(--panel-transition);
            box-sizing: border-box;
            overflow: hidden;
            border: 1px solid rgba(0,0,0,0.08);
            box-shadow: 0 2px 12px rgba(0,0,0,0.12);
            color: #1a1a1a;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            will-change: transform;
        }
        /* 高级UI开启：毛玻璃 + 物理质感 */
        #ai-helper-panel.panel-glass {
            background: rgba(255, 255, 255, 0.15);
            backdrop-filter: blur(16px) saturate(200%);
            -webkit-backdrop-filter: blur(16px) saturate(200%);
            border: none;
            box-shadow: 0 0 0 1px rgba(255,255,255,0.2), 0 8px 32px rgba(0,0,0,0.2), inset 0 2px 0 rgba(255,255,255,0.3);
            will-change: transform;
        }
        #ai-helper-panel::before {
            content: '';
            position: absolute;
            inset: 0;
            border-radius: var(--panel-radius, 20px);   /* 【2.5.22】跟随面板，杜绝双圆角 */
            padding: 1px;
            background: linear-gradient(135deg, rgba(255,255,255,0.8) 0%, rgba(255,255,255,0.2) 50%, rgba(0,0,0,0.1) 100%);
            -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            -webkit-mask-composite: xor;
            mask-composite: exclude;
            pointer-events: none;
            z-index: 10;
            opacity: 0;
        }
        #ai-helper-panel.panel-glass::before {
            opacity: 1;
        }
        #ai-helper-panel.mini {
            /* 收起：真正的圆形按钮，不保留完整面板的长宽比例。 */
            width: 50px;
            height: 50px;
            transform: none !important;
            border-radius: 50%;
            --panel-radius: 50%;   /* 【2.5.22】mini 圆球：描边环同步为圆 */
            padding: 0;              /* 球心定位基准干净 */
            cursor: pointer;
        }
        /* mini 态内容整体渐隐（不删 DOM、不 display:none，避免布局抖动）
           只隐藏 head 内的兄弟元素（标题 span、⚙ 按钮），toggle 所在按钮组 div 保持 opacity:1，
           这样 #panel-toggle 不会被父级 opacity 合成压没，mini 态 ✨ 能正常显形 */
        #ai-helper-panel.mini .head > span,
        #ai-helper-panel.mini #dev-toggle-btn,
        #ai-helper-panel.mini .panel-tabs,
        #ai-helper-panel.mini .panel-tab-view {
            opacity: 0;
            visibility: hidden;
            transition: opacity 0.2s ease, visibility 0.2s ease;
            pointer-events: none;
        }
        /* mini 态高亮光斑禁用（防小球残影） */
        #ai-helper-panel.mini #panel-highlight {
            opacity: 0 !important;
        }
        /* mini 态收起按钮变身居中的 ✨ 圆钮 */
        #ai-helper-panel.mini #panel-toggle {
            position: absolute;
            inset: 0;
            margin: auto;
            width: 50px;
            height: 50px;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 22px;
            padding: 0;
            transform: none;
            background: #1890ff;
            color: #fff;
            box-shadow: 0 4px 16px rgba(24,144,255,0.4);
        }
        #panel-highlight {
            position: absolute;
            width: 200px;
            height: 200px;
            background: radial-gradient(circle, rgba(255,255,255,0.6) 0%, transparent 70%);
            border-radius: 50%;
            pointer-events: none;
            z-index: 5;
            opacity: 0;
            transition: opacity 0.3s ease;
            mix-blend-mode: overlay;
        }
        /* 高级UI关闭（白色面板）时不渲染光斑 */
        #ai-helper-panel:not(.panel-glass) #panel-highlight {
            display: none;
        }
        #ai-helper-panel .head {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 15px;
            cursor: inherit;
            padding-bottom: 10px;
            border-bottom: 1px solid rgba(0,0,0,0.1);
        }
        /* 整个面板可拖提示：统一抓手（悬停grab，拖动中grabbing），控件区域恢复默认 */
        #ai-helper-panel, #dev-panel { cursor: grab; }
        #ai-helper-panel.dragging, #dev-panel.dragging { cursor: grabbing !important; }
        #ai-helper-panel input, #ai-helper-panel button, #ai-helper-panel textarea, #ai-helper-panel select, #ai-helper-panel label, #ai-helper-panel a,
        #dev-panel input, #dev-panel button, #dev-panel textarea, #dev-panel select, #dev-panel label, #dev-panel a { cursor: default; }
        #ai-helper-panel .head span {
            font-weight: bold;
            font-size: 16px;
            color: #333;
        }
        #ai-helper-panel .item {
            margin: 10px 0;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        #ai-helper-panel label {
            font-weight: 500;
        }
        /* 【2.5.21】.item 是 flex 容器，label 与右侧控件同为一行的 flex item：
           中文标签默认 min-width:auto + 可折行，右侧控件一宽（如「填入答案 + 提交本次考试 + 开关」）
           就把 label 挤成竖排（实测「手动提交」折成「手动提/交」两行）。
           标签是定长文案，一律不折、不被压缩；要收缩就压右侧的弹性内容。 */
        #ai-helper-panel .item > label {
            flex-shrink: 0;
            white-space: nowrap;
        }
        #ai-helper-panel input[type="text"], #ai-helper-panel select {
            width: 150px;
            padding: 6px 10px;
            border: 1px solid rgba(0,0,0,0.1);
            border-radius: 8px;
            background: rgba(255,255,255,0.5);
            font-size: 13px;
            outline: none;
            transition: border 0.2s;
        }
        #ai-helper-panel input[type="text"]:focus, #ai-helper-panel select:focus {
            border-color: #1890ff;
            background: rgba(255,255,255,0.8);
        }
        #ai-helper-panel input[type="checkbox"] {
            accent-color: #1890ff;
            width: 16px;
            height: 16px;
        }
        #ai-helper-panel button {
            background: #1890ff;
            color: #fff;
            border: none;
            border-radius: 999px;
            padding: 6px 14px;
            cursor: pointer;
            transition: all 0.2s ease;
            font-weight: 500;
        }
        #ai-helper-panel button:hover {
            background: #40a9ff;
            transform: translateY(-1px);
        }
        #ai-helper-panel .btn-group {
            display: flex;
            gap: 10px;
            margin-top: 15px;
        }
        #ai-helper-panel .btn-group button {
            flex: 1;
            padding: 10px 0;
        }
        /* iOS 风格开关（复选框 → 开关按钮） */
        #ai-helper-panel .switch-wrap, #dev-panel .switch-wrap {
            display: inline-flex;
            align-items: center;
            cursor: pointer;
            position: relative;
            width: 42px;
            height: 24px;
        }
        #ai-helper-panel .switch-wrap input[type="checkbox"], #dev-panel .switch-wrap input[type="checkbox"] {
            appearance: none;
            -webkit-appearance: none;
            width: 42px;
            height: 24px;
            border-radius: 999px;
            background: rgba(0,0,0,0.18);
            margin: 0;
            position: absolute;
            z-index: 1;
            opacity: 0;
            outline: none;
            cursor: pointer;
        }
        #ai-helper-panel .switch-wrap .switch-track, #dev-panel .switch-wrap .switch-track {
            width: 42px;
            height: 24px;
            border-radius: 999px;
            background: rgba(0,0,0,0.18);
            position: relative;
            display: inline-block;
            transition: background 0.25s;
            pointer-events: none;
        }
        #ai-helper-panel .switch-wrap .switch-track .switch-knob, #dev-panel .switch-wrap .switch-track .switch-knob {
            position: absolute;
            top: 2px;
            left: 2px;
            width: 20px;
            height: 20px;
            border-radius: 50%;
            background: #fff;
            box-shadow: 0 1px 3px rgba(0,0,0,0.3);
            transition: left 0.25s;
        }
        #ai-helper-panel .switch-wrap .switch-track.on, #dev-panel .switch-wrap .switch-track.on {
            background: #1890ff;
        }
        #ai-helper-panel .switch-wrap .switch-track.on .switch-knob, #dev-panel .switch-wrap .switch-track.on .switch-knob {
            left: 20px;
        }
        /* 视频倍速进度条（主面板 + 开发者面板统一样式） */
        #ai-helper-panel input[type="range"],
        #dev-panel input[type="range"] {
            -webkit-appearance: none;
            appearance: none;
            width: 100%;
            box-sizing: border-box;
            height: 20px;
            background: transparent;
            border: none;
            outline: none;
            margin: 0;
            padding: 0;
        }
        #ai-helper-panel input[type="range"]::-webkit-slider-runnable-track,
        #dev-panel input[type="range"]::-webkit-slider-runnable-track {
            height: 4px;
            border-radius: 999px;
            background: #e5e6eb;
            margin-top: 8px;
        }
        #ai-helper-panel input[type="range"]::-webkit-slider-thumb,
        #dev-panel input[type="range"]::-webkit-slider-thumb {
            -webkit-appearance: none;
            appearance: none;
            width: 18px;
            height: 18px;
            border-radius: 50%;
            background: #fff;
            border: 2px solid #1890ff;
            box-shadow: 0 1px 3px rgba(0,0,0,0.2);
            cursor: pointer;
            margin-top: -7px;
        }
        /* 【3.3.0】倍速滑块「推荐区间」染色：轨道在 2x–3x 段填绿。
           区间端点按 min=1 / max=6 线性折算 —— 2x ⇒ 20%，3x ⇒ 40%；
           其余段保持原浅灰，绿色段本身就是推荐标记，不额外加控件。
           （特异性 2 个 id，压过上面 input[type="range"] 那条 #e5e6eb） */
        #ai-helper-panel #video-speed::-webkit-slider-runnable-track,
        #dev-panel #video-speed::-webkit-slider-runnable-track {
            background: linear-gradient(90deg,
                #e5e6eb 0%, #e5e6eb 20%,
                #52c41a 20%, #52c41a 40%,
                #e5e6eb 40%, #e5e6eb 100%);
        }
        /* 面板 tab 栏（分段控件风格：整条浅灰底 + 蓝色胶囊滑块） */
        #ai-helper-panel .panel-tabs {
            position: relative;
            display: flex;
            gap: 4px;
            margin-bottom: 14px;
            background: rgba(0,0,0,0.05);
            padding: 3px;
            border-radius: 999px;
        }
        #ai-helper-panel .panel-tab-indicator {
            position: absolute;
            top: 3px;
            bottom: 3px;
            left: 3px;
            width: 0;
            border-radius: 999px;
            background: #1890ff;
            box-shadow: 0 2px 8px rgba(24,144,255,0.4);
            transition: left 0.7s cubic-bezier(0.22, 1, 0.36, 1), width 0.7s cubic-bezier(0.22, 1, 0.36, 1);
            z-index: 0;
            pointer-events: none;
        }
        #ai-helper-panel .panel-tab {
            position: relative;
            z-index: 1;
            flex: 1;
            padding: 7px 0;
            font-size: 12px;
            font-weight: 600;
            background: transparent;
            color: #666;
            border: none;
            border-radius: 999px;
            cursor: pointer;
            transition: background 0.25s, color 0.25s, transform 0.25s;
        }
        #ai-helper-panel .panel-tab.active {
            color: #0b1f3a;
            transform: scale(1.12);
        }
        #ai-helper-panel .panel-tabs .panel-tab,
        #ai-helper-panel .panel-tabs .panel-tab:hover {
            background: transparent;
        }
        #ai-helper-panel .panel-tabs .panel-tab:hover:not(.active) {
            background: rgba(24,144,255,0.12);
        }
        #ai-helper-panel .panel-tab:hover:not(.active) {
            background: rgba(24,144,255,0.12);
            color: #1890ff;
        }
        /* 介绍子 tab（分段控件，独立于主 tab；胶囊 indicator + 内容平移 + 拖动吸附） */
        #ai-helper-panel .intro-sub-tabs {
            position: relative;
            display: flex;
            gap: 4px;
            margin-bottom: 10px;
            background: rgba(0,0,0,0.05);
            padding: 3px;
            border-radius: 999px;
        }
        #ai-helper-panel .intro-indicator {
            position: absolute;
            top: 3px;
            bottom: 3px;
            left: 3px;
            width: 0;
            border-radius: 999px;
            background: #1890ff;
            box-shadow: 0 2px 6px rgba(24,144,255,0.4);
            transition: left 0.7s cubic-bezier(0.22, 1, 0.36, 1), width 0.7s cubic-bezier(0.22, 1, 0.36, 1);
            z-index: 0;
            pointer-events: none;
        }
        #ai-helper-panel .intro-sub-tab {
            position: relative;
            z-index: 1;
            flex: 1;
            padding: 5px 0;
            font-size: 11px;
            font-weight: 600;
            background: transparent;
            color: #666;
            border: none;
            border-radius: 999px;
            cursor: pointer;
            transition: color 0.25s;
            white-space: nowrap;
        }
        /* 覆盖通用 button:hover 蓝色：介绍子 tab 自身 hover 保持透明，仅非激活 tab 显示浅蓝（与主 tab / dev tab 同款修复） */
        #ai-helper-panel .intro-sub-tabs .intro-sub-tab,
        #ai-helper-panel .intro-sub-tabs .intro-sub-tab:hover {
            background: transparent;
            transform: none;
        }
        #ai-helper-panel .intro-sub-tabs .intro-sub-tab:hover:not(.active) {
            background: rgba(24,144,255,0.12);
        }
        #ai-helper-panel .intro-sub-tab:hover:not(.active) {
            background: rgba(24,144,255,0.12);
            color: #1890ff;
        }
        #ai-helper-panel .intro-sub-tab.active {
            color: #fff;
        }
        /* 介绍内容视口：横向 carousel 平移（无滚动条，内容自然高度） */
        #ai-helper-panel .intro-sub-view {
            position: relative;
            overflow: hidden;
        }
        #ai-helper-panel .intro-sub-track {
            display: flex;
        }
        #ai-helper-panel.tab-anim .intro-sub-track {
            transition: transform 0.5s cubic-bezier(0.22,1,0.36,1);
        }
        #ai-helper-panel .intro-sub-content {
            flex: 0 0 100%;
            min-width: 100%;
            box-sizing: border-box;
            overflow: hidden; /* 将购买胶囊及其阴影限制在所属页内，避免邻页边缘漏色。 */
        }
        #ai-helper-panel .intro-goods-name {
            font-size: 14px;
            font-weight: 700;
            color: #333;
        }
        #ai-helper-panel .intro-price-btn {
            display: inline-flex;
            align-items: center;
            padding: 3px 10px;
            font-size: 12px;
            font-weight: 700;
            color: #fff;
            background: #1890ff;
            border-radius: 999px;
            text-decoration: none;
            box-shadow: 0 2px 6px rgba(24,144,255,0.3);
            transition: filter 0.2s, transform 0.2s;
            white-space: nowrap;
        }
        #ai-helper-panel .intro-price-btn:hover {
            filter: brightness(1.1);
            transform: translateY(-1px);
            color: #fff;
            background: #1890ff;
        }
        #ai-helper-panel .intro-badge {
            display: inline-block;
            margin: 4px 0 6px;
            padding: 1px 8px;
            font-size: 11px;
            color: #1890ff;
            background: rgba(24,144,255,0.1);
            border-radius: 999px;
        }
        #ai-helper-panel .intro-spec {
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
        }
        #ai-helper-panel .intro-spec td {
            padding: 5px 8px;
            border-bottom: 1px dashed rgba(0,0,0,0.08);
        }
        #ai-helper-panel .intro-spec td:first-child {
            color: #888;
            width: 76px;
            white-space: nowrap;
        }
        #ai-helper-panel .intro-spec td:last-child {
            font-weight: 600;
            color: #333;
        }
        #ai-helper-panel .intro-fit {
            margin-top: 8px;
            padding: 6px 8px;
            font-size: 12px;
            color: #333;
            background: rgba(24,144,255,0.08);
            border-radius: 8px;
            line-height: 1.5;
        }
        #ai-helper-panel .intro-desc {
            margin-top: 8px;
            font-size: 12px;
            color: #666;
            line-height: 1.6;
        }
        /* Tab 内容切换动画：整页平移 */
        #ai-helper-panel .panel-tab-view {
            position: relative; overflow: hidden;
        }
        #ai-helper-panel .panel-tab-track {
            display: flex;
        }
        #ai-helper-panel .panel-tab-content {
            flex: 0 0 100%; min-width: 100%; box-sizing: border-box;
            padding: 0 10px;
        }
        #ai-helper-panel #tab-answer.answer-locked { position:relative; cursor:not-allowed; }
        #ai-helper-panel #tab-answer.answer-locked > * { opacity:.35; filter:grayscale(1); pointer-events:none; }
        #ai-helper-panel #tab-answer.answer-locked::after { content:''; position:absolute; inset:0; }
        #ai-helper-panel.tab-anim .panel-tab-track {
            transition: transform 0.5s cubic-bezier(0.22,1,0.36,1);
        }
        #ai-helper-panel.tab-anim:not(.mini) .panel-tab-view {
            transition: height 0.5s cubic-bezier(0.22,1,0.36,1);
        }
        /* 复习模式悬停提示 */
        .review-info-btn {
            display: inline-flex; align-items: center; justify-content: center;
            width: 16px; height: 16px; border-radius: 50%;
            background: rgba(24,144,255,0.15); color: #1890ff;
            font-size: 11px; font-weight: bold; cursor: help;
            position: relative;
        }
        .review-info-btn::after {
            content: attr(data-tooltip);
            position: absolute; top: 100%; right: 0; z-index: 99999;
            width: 220px; padding: 8px 10px; border-radius: 8px;
            background: rgba(0,0,0,0.85); color: #fff; font-size: 11px;
            line-height: 1.5; font-weight: normal; text-align: left;
            opacity: 0; visibility: hidden; transition: opacity 0.2s, visibility 0.2s;
            pointer-events: none; white-space: normal;
        }
        .review-info-btn:hover::after {
            opacity: 1; visibility: visible;
        }
        /* 考试提交槽位：开关常驻（关闭态也不消失，随时可切回）；【2.5.16】手动态两枚按钮（填入答案 / 提交本次考试）
           仅在关闭自动提交时淡入，自动态一起淡出，开关位置不动 */
        #ai-helper-panel .exam-submit-slot {
            display: flex; align-items: center; justify-content: flex-end; gap: 8px;
            min-height: 26px;
            /* 【2.5.21】不让槽位反向压缩左侧标签（配合 .item > label 的 nowrap）；
               空间不足时由槽位内部换行，而不是把「手动提交」挤成竖排。 */
            flex-shrink: 0;
        }
        #ai-helper-panel .exam-submit-slot .exam-manual-submit-btn {
            padding: 4px 12px; border: none; border-radius: 8px;
            background: #1890ff; color: #fff; font-size: 12px; font-weight: bold;
            cursor: pointer; white-space: nowrap; line-height: 18px;
            transition: opacity 0.25s ease, transform 0.25s ease;
            /* 【2.5.21】按钮文案也定长，不被压窄（压窄会折行） */
            flex-shrink: 0;
        }
        /* 【2.5.16】「填入答案」与「提交本次考试」并排：同为实心蓝，靠深浅区分（浅一档 = 填入）。
           必须写在这里 —— 与 [data-empty="1"] / [data-state=...] 打平时靠先后顺序定胜负，
           排在它们前面，灰态与各状态色才能照常生效 */
        #ai-helper-panel .exam-submit-slot .exam-manual-submit-btn.exam-fill-btn {
            background: #40a9ff;
        }
        #ai-helper-panel .exam-submit-slot .exam-manual-submit-btn.exam-fill-btn[data-state="idle"]:hover:not([data-empty="1"]) {
            background: #69c0ff;
        }
        /* 无答案时不用 disabled（Chromium 不给 disabled 控件派发鼠标事件，悬停提示会失效），
           改用 data-empty 视觉 + cursor:help，点击时由 JS 告警拦截 */
        #ai-helper-panel .exam-submit-slot .exam-manual-submit-btn[data-state="idle"]:hover:not([data-empty="1"]) {
            background: #40a9ff;
        }
        #ai-helper-panel .exam-submit-slot .exam-manual-submit-btn[data-empty="1"] {
            background: rgba(0,0,0,0.12); color: rgba(0,0,0,0.35); cursor: help;
        }
        #ai-helper-panel .exam-submit-slot .exam-manual-submit-btn[data-state="submitting"] {
            background: rgba(24,144,255,0.65); cursor: default;
        }
        /* 【2.5.19】取消 [data-state="done"] 成功态、[data-state="failed"] 失败态：
           按钮点击后一律回常态（idle），成败只在 toast 里说；失败想再试直接再点一次就行，
           不必让按钮变色喊「重试填入 / 重试提交」 */
        /* 自动态：按钮淡出右移并让出指针（visibility 延迟到淡出结束才隐藏），开关始终在位 */
        #ai-helper-panel .exam-submit-slot.is-auto .exam-manual-submit-btn {
            opacity: 0; transform: translateX(6px); pointer-events: none; visibility: hidden;
            transition: opacity 0.25s ease, transform 0.25s ease, visibility 0s linear 0.25s;
        }
        .ai-toast {
            position: fixed;
            right: 20px;
            padding: 12px 20px;
            border-radius: 8px;
            color: white;
            font-weight: bold;
            z-index: 10000000;
            box-shadow: 0 4px 12px rgba(0,0,0,0.2);
            animation: slideIn 0.3s cubic-bezier(0.22, 1, 0.36, 1);
        }
        /* 联系开发者留言弹窗（与主面板/开发者面板统一风格；高级UI开=毛玻璃） */
        #feedback-overlay {
            position: fixed; inset: 0;
            background: rgba(0,0,0,0.45);
            z-index: 9999999;
            display: flex; align-items: center; justify-content: center;
        }
        #feedback-overlay .feedback-modal {
            width: min(440px, 90vw);
            background: #fff;
            border: 1px solid rgba(0,0,0,0.08);
            box-shadow: 0 8px 30px rgba(0,0,0,0.25);
            border-radius: 20px;
            padding: 20px 22px;
            font-size: 13px;
            color: #333;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        }
        #feedback-overlay .feedback-modal.panel-glass {
            background: rgba(255,255,255,0.15);
            backdrop-filter: blur(16px) saturate(200%);
            -webkit-backdrop-filter: blur(16px) saturate(200%);
            border: none;
            box-shadow: 0 0 0 1px rgba(255,255,255,0.2), 0 8px 32px rgba(0,0,0,0.2), inset 0 2px 0 rgba(255,255,255,0.3);
        }
        #feedback-overlay .feedback-modal input,
        #feedback-overlay .feedback-modal textarea {
            width: 100%;
            box-sizing: border-box;
            border: 1px solid rgba(0,0,0,0.1);
            border-radius: 8px;
            background: rgba(255,255,255,0.5);
            padding: 8px;
            font-size: 13px;
            font-family: inherit;
            color: #333;
            outline: none;
            transition: border 0.2s;
        }
        #feedback-overlay .feedback-modal input:focus,
        #feedback-overlay .feedback-modal textarea:focus {
            border-color: #1890ff;
            background: rgba(255,255,255,0.8);
        }
        #feedback-overlay .feedback-modal button {
            background: #1890ff;
            color: #fff;
            border: none;
            border-radius: 999px;
            padding: 8px 18px;
            cursor: pointer;
            transition: all 0.2s ease;
            font-weight: 500;
            font-size: 13px;
        }
        #feedback-overlay .feedback-modal button:hover {
            background: #40a9ff;
            transform: translateY(-1px);
        }
        #feedback-overlay .feedback-modal .fb-title {
            font-size: 15px; font-weight: bold; color: #333;
        }
        /* 说明区：遇到问题 / 每日限额 两行统一为淡蓝底黑色字提示条（背景微蓝，文字黑色） */
        #feedback-overlay .feedback-modal .fb-desc {
            color: #333;
            background: rgba(24,144,255,0.08);
            border: 1px solid rgba(24,144,255,0.2);
            padding: 8px 10px;
            border-radius: 8px;
            font-size: 12px;
            line-height: 1.6;
            margin-bottom: 6px;
            font-weight: 500;
        }
        #feedback-overlay .feedback-modal .fb-limit {
            color: #333;
            background: rgba(24,144,255,0.08);
            border: 1px solid rgba(24,144,255,0.2);
            padding: 6px 10px;
            border-radius: 8px;
            font-size: 12px;
            line-height: 1.5;
            margin-bottom: 10px;
            font-weight: 500;
        }
        /* 购买卡密/测试连接/联系开发者按钮悬停提示：已改为 JS 动态 tooltip（挂 body，见 createPanel 内绑定） */
        #ai-helper-panel #buy-btn,
        #ai-helper-panel #test-api-btn,
        #ai-helper-panel #contact-btn {
            position: relative;
            z-index: 100;
        }
        #ai-helper-panel .auth-actions {
            flex-wrap: nowrap;
        }
        #ai-helper-panel .auth-actions button {
            flex: 1 1 0;
            min-width: 0;
            white-space: nowrap;
            padding: 4px 6px !important;
            font-size: 12px;
        }
        /* 底部说明折叠条（计费说明 / 价格说明，左对齐，收起态提示点击展开） */
        #ai-helper-panel .price-note-toggle {
            display: block;
            width: 100%;
            margin: 4px 0 0;
            padding: 3px 0;
            font-size: 10px;
            color: #aaa;
            background: transparent;
            border: none;
            cursor: pointer;
            text-align: left;
        }
        #ai-helper-panel .price-note-toggle:hover {
            color: #1890ff;
            background: transparent;
            transform: none;
        }
        #ai-helper-panel .price-note-body, #dev-panel .price-note-body {
            display: none;
            margin-top: 4px;
            padding: 6px 8px;
            font-size: 10px;
            color: #888;
            line-height: 1.6;
            text-align: left;
            background: rgba(0,0,0,0.03);
            border-radius: 8px;
        }
        #ai-helper-panel .price-note-body.open, #dev-panel .price-note-body.open {
            display: block;
        }
        /* 【2.5.11】标题行内的紧凑折叠按钮（参数行「ⓘ 说明」），不占独立一行 */
        #ai-helper-panel .price-note-toggle.inline-note, #dev-panel .price-note-toggle.inline-note {
            display: inline-block;
            width: auto;
            margin: 0;
            padding: 0;
            font-size: 10px;
            line-height: 1;
            white-space: nowrap;
        }
        /* 【2.5.12】考试参数由滑块改为数字输入框：省掉滑块本体与量程行，数值直接可改 */
        #ai-helper-panel .exam-num-input {
            width: 52px;
            margin: 0;
            padding: 2px 6px;
            border: 1px solid rgba(24,144,255,0.35);
            border-radius: 6px;
            background: #fff;
            color: #1890ff;
            font-size: 12px;
            font-weight: bold;
            line-height: 18px;
            text-align: center;
            outline: none;
            transition: border-color 0.2s ease, box-shadow 0.2s ease;
        }
        /* 数字微调箭头在 52px 宽度下会挤掉数字，去掉；微调走键盘上/下或直接输入 */
        #ai-helper-panel .exam-num-input::-webkit-outer-spin-button,
        #ai-helper-panel .exam-num-input::-webkit-inner-spin-button {
            -webkit-appearance: none;
            margin: 0;
        }
        #ai-helper-panel .exam-num-input:focus {
            border-color: #1890ff;
            box-shadow: 0 0 0 2px rgba(24,144,255,0.15);
        }
        #ai-helper-panel .exam-param-unit {
            font-size: 12px;
            font-weight: bold;
            color: #1890ff;
            white-space: nowrap;
        }
        /* 【2.5.12】考试操作行：开始考试 / 一键完成，同宽并排 */
        #ai-helper-panel .exam-action-row {
            display: flex;
            gap: 8px;
        }
        #ai-helper-panel .exam-act-btn {
            flex: 1;
            padding: 6px 8px;
            border: none;
            border-radius: 999px;
            font-size: 12px;
            font-weight: bold;
            cursor: pointer;
            white-space: nowrap;
            transition: background 0.2s ease, color 0.2s ease, transform 0.2s ease;
        }
        /* 【2.5.13】两枚按钮统一蓝色调：状态只用蓝色深浅区分，不引入绿/红等异色 */
        /* 「开始考试·未开始」主蓝实心 */
        #ai-helper-panel .exam-act-btn.exam-act-start[data-on="0"] {
            background: #1890ff; color: #fff;
        }
        #ai-helper-panel .exam-act-btn.exam-act-start[data-on="0"]:hover {
            background: #40a9ff;
        }
        /* 「开始考试·已开始」浅蓝底 + 蓝字（点击即停），与实心态仅靠色深区分 */
        #ai-helper-panel .exam-act-btn.exam-act-start[data-on="1"] {
            background: rgba(24,144,255,0.14); color: #1890ff;
        }
        #ai-helper-panel .exam-act-btn.exam-act-start[data-on="1"]:hover {
            background: rgba(24,144,255,0.26); color: #096dd9;
        }
        /* 「一键完成」比主蓝浅一档的实心蓝，与「开始考试」并排仍可区分 */
        #ai-helper-panel .exam-act-btn.exam-act-oneclick {
            background: #40a9ff; color: #fff;
        }
        #ai-helper-panel .exam-act-btn.exam-act-oneclick:hover {
            background: #69c0ff;
        }

        @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
        @keyframes slideOut { from { transform: translateX(0); opacity: 1; } to { transform: translateX(100%); opacity: 0; } }

        /* 开发者独立悬浮窗 —— 与主面板统一风格 */
        #dev-panel {
            position: fixed;
            top: 120px;
            left: 20px;
            width: 300px;
            min-height: 280px;
            background: #ffffff;
            border-radius: var(--panel-radius, 20px);
            padding: 20px;
            z-index: 10000000;
            font-size: 14px;
            user-select: none;
            display: none;
            flex-direction: column;
            overflow: hidden;
            border: 1px solid rgba(0,0,0,0.08);
            box-shadow: 0 2px 12px rgba(0,0,0,0.12);
            color: #1a1a1a;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            transition: var(--panel-transition);
        }
        #dev-panel.panel-glass {
            background: rgba(255, 255, 255, 0.15);
            backdrop-filter: blur(16px) saturate(200%);
            -webkit-backdrop-filter: blur(16px) saturate(200%);
            border: none;
            box-shadow: 0 0 0 1px rgba(255,255,255,0.2), 0 8px 32px rgba(0,0,0,0.2), inset 0 2px 0 rgba(255,255,255,0.3);
        }
        #dev-panel::before {
            content: '';
            position: absolute; inset: 0;
            border-radius: var(--panel-radius, 20px);   /* 【2.5.22】跟随面板，杜绝双圆角 */
            padding: 1px;
            background: linear-gradient(135deg, rgba(255,255,255,0.8) 0%, rgba(255,255,255,0.2) 50%, rgba(0,0,0,0.1) 100%);
            -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
            -webkit-mask-composite: xor; mask-composite: exclude;
            pointer-events: none; z-index: 10;
            opacity: 0;
            transition: opacity 0.3s ease;
        }
        #dev-panel.panel-glass::before {
            opacity: 1;
        }
        #dev-panel:not(.panel-glass) .dev-highlight {
            display: none;
        }
        #dev-panel.open { display: flex; }
        #dev-panel { transform-origin: top left; }
        #dev-panel.dev-morphing {
            min-height: 0;
            padding: 0 !important;
            transition: none !important;
        }
        #dev-panel.dev-morphing::before { border-radius: inherit; }
        #dev-panel.dev-measuring, #dev-panel.dev-measuring * {
            transition: none !important;
        }
        #dev-panel .dev-morph-content {
            display: flex;
            flex-direction: column;
            flex-shrink: 0;
            box-sizing: border-box;
        }
        #dev-panel .dev-morph-icon {
            position: absolute;
            inset: 0;
            display: grid;
            place-items: center;
            color: #fff;
            pointer-events: none;
        }
        #dev-panel .dev-highlight {
            position: absolute; width: 180px; height: 180px;
            background: radial-gradient(circle, rgba(255,255,255,0.6) 0%, transparent 70%);
            border-radius: 50%; pointer-events: none; z-index: 5;
            opacity: 0; transition: opacity 0.3s ease; mix-blend-mode: overlay;
        }
        #dev-panel .dev-head {
            display: flex; justify-content: space-between; align-items: center;
            margin-bottom: 12px; padding-bottom: 8px;
            border-bottom: 1px solid rgba(0,0,0,0.1);
            cursor: inherit; font-weight: bold; font-size: 16px; color: #333;
            position: relative; z-index: 11;
        }
        #dev-panel .dev-body {
            position: relative; z-index: 11;
            flex: 1;
            display: flex;
            flex-direction: column;
            overflow: hidden;
        }
        #dev-panel .dev-tabs {
            position: relative;
            display: flex; gap: 4px; margin-bottom: 12px;
            background: rgba(0,0,0,0.05); padding: 3px; border-radius: 999px;
        }
        /* dev 面板胶囊滑块（与主面板一致） */
        #dev-panel .dev-tab-indicator {
            position: absolute;
            top: 3px; bottom: 3px; left: 3px;
            width: 0;
            border-radius: 999px;
            background: #1890ff;
            box-shadow: 0 2px 8px rgba(24,144,255,0.4);
            transition: left 0.7s cubic-bezier(0.22, 1, 0.36, 1), width 0.7s cubic-bezier(0.22, 1, 0.36, 1);
            z-index: 0;
            pointer-events: none;
        }
        #dev-panel .dev-tab-btn {
            position: relative;
            z-index: 1;
            flex: 1; padding: 7px 0; font-size: 12px; font-weight: 600;
            background: transparent; color: #666; border: none; border-radius: 999px;
            cursor: pointer; box-shadow: none; text-align: center;
            transition: background 0.25s, color 0.25s, transform 0.25s;
        }
        #dev-panel .dev-tab-btn.active {
            color: #0b1f3a; font-weight: 600;
            transform: scale(1.12);
        }
        /* 覆盖通用 button:hover 蓝色：dev tab 自身 hover 保持透明，仅非激活 tab 显示浅蓝 */
        #dev-panel .dev-tabs .dev-tab-btn,
        #dev-panel .dev-tabs .dev-tab-btn:hover {
            background: transparent;
        }
        #dev-panel .dev-tabs .dev-tab-btn:hover:not(.active) {
            background: rgba(24,144,255,0.12);
        }
        #dev-panel .dev-tab-btn:hover:not(.active) {
            background: rgba(24,144,255,0.12); color: #1890ff;
        }
        #dev-panel .dev-tab-view { position: relative; overflow: hidden; }
        #dev-panel .dev-tab-track { display: flex; }
        #dev-panel .dev-tab-view { max-height: calc(100vh - 180px); overflow-y: auto; }
        #dev-panel #exam-advanced-controls .item { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:8px 0; }
        #dev-panel #exam-advanced-controls input[type="number"] { width:64px; box-sizing:border-box; }
        #ai-helper-panel #tab-exam .exam-submit-slot { min-width:0; flex-shrink:1; flex-wrap:wrap; }
        #ai-helper-panel #tab-exam progress { box-sizing:border-box; max-width:100%; }
        #dev-panel .dev-tab-content { flex: 0 0 100%; min-width: 100%; box-sizing: border-box; display: block; padding: 0 8px; }
        /* dev 面板 tab 内容切换动画（与主面板同步，整页平移） */
        #dev-panel.tab-anim .dev-tab-track {
            transition: transform 0.5s cubic-bezier(0.22,1,0.36,1);
        }
        #dev-panel.tab-anim .dev-tab-view {
            transition: height 0.5s cubic-bezier(0.22,1,0.36,1);
        }
        #dev-panel .dev-ui-sub-tabs {
            position: relative; display: flex; gap: 4px; margin: 2px 0 10px;
            background: rgba(0,0,0,0.05); padding: 3px; border-radius: 999px;
        }
        #dev-panel .dev-ui-sub-indicator {
            position: absolute; top: 3px; bottom: 3px; left: 3px; width: 0;
            border-radius: 999px; background: rgba(24,144,255,0.85);
            transition: left 0.5s cubic-bezier(0.22,1,0.36,1), width 0.5s cubic-bezier(0.22,1,0.36,1);
            pointer-events: none;
        }
        #dev-panel .dev-ui-sub-tab {
            position: relative; z-index: 1; flex: 1; padding: 5px 0; border: 0;
            border-radius: 999px !important; background: transparent; color: #666; font-size: 11px; font-weight: 600;
            box-shadow: none; text-align: center; transition: background 0.25s, color 0.25s;
        }
        #dev-panel .dev-ui-sub-tab.active { color: #fff; }
        #dev-panel .dev-ui-sub-tabs .dev-ui-sub-tab,
        #dev-panel .dev-ui-sub-tabs .dev-ui-sub-tab:hover {
            border-radius: 999px !important; background: transparent; box-shadow: none; transform: none;
        }
        #dev-panel .dev-ui-sub-tabs .dev-ui-sub-tab:hover:not(.active) {
            background: rgba(24,144,255,0.12); color: #1890ff;
        }
        #dev-panel .dev-ui-sub-view { position: relative; overflow: hidden; }
        #dev-panel .dev-ui-sub-track { display: flex; }
        #dev-panel .dev-ui-sub-content { flex: 0 0 100%; min-width: 100%; box-sizing: border-box; padding: 0 5px; }
        #dev-panel.tab-anim .dev-ui-sub-track { transition: transform 0.5s cubic-bezier(0.22,1,0.36,1); }
        #dev-panel.tab-anim .dev-ui-sub-view { transition: height 0.5s cubic-bezier(0.22,1,0.36,1); }
        #dev-panel #tab-log.dev-tab-content { display: flex; flex-direction: column; overflow: hidden; }
        #dev-panel textarea {
            width: 100%; height: 44px; padding: 4px 6px; border: 1px solid rgba(0,0,0,0.1);
            border-radius: 8px; font-size: 12px; resize: vertical; background: rgba(255,255,255,0.5);
            font-family: inherit; outline: none;
            box-sizing: border-box;   /* 防止 100%+padding 溢出到相邻 tab 页 */
        }
        #dev-panel textarea:focus { border-color: #1890ff; background: rgba(255,255,255,0.8); }
        #log-view {
            width: 100%; flex: 0 1 auto; height: 200px; min-height: 100px; max-height: 600px;
            resize: vertical; padding: 6px 8px; border: 1px solid rgba(0,0,0,0.1);
            border-radius: 8px; font-size: 12px; font-family: Consolas, "Courier New", monospace;
            background: rgba(0,0,0,0.04); color: #333; overflow: auto;
            white-space: pre-wrap; word-break: break-all; outline: none;
            box-sizing: border-box;
        }
        #dev-panel button {
            background: #1890ff; color: #fff; border: none;
            border-radius: 999px; padding: 6px 14px; cursor: pointer;
            transition: all 0.2s ease; font-weight: 500;
        }
        #dev-panel button:hover {
            background: #40a9ff; transform: translateY(-1px);
        }
        #dev-panel .mini-btn { padding: 2px 8px; font-size: 11px; box-shadow: none; }
        #dev-panel .section-title { font-size: 12px; color: #999; margin: 6px 0 3px; font-weight: bold; }
        #dev-panel .close-btn {
            background: rgba(24,144,255,0.15) !important; color: #1890ff; font-size: 16px;
            cursor: pointer; padding: 2px 8px; box-shadow: none !important; line-height: 1;
        }
        #dev-panel .close-btn:hover { color: #ff4d4f; }
        #dev-panel .item { margin: 8px 0; display: flex; justify-content: space-between; align-items: center; }
        #dev-panel label { font-weight: 500; font-size: 13px; }
        #dev-panel input[type="checkbox"] { accent-color: #1890ff; width: 16px; height: 16px; }

        /* ============ 物理系彩蛋 UI ============ */
        /* 1. 按钮果冻按压（欠阻尼回弹） */
        #ai-helper-panel button, #dev-panel button { transform-origin: center; will-change: transform; }
        #ai-helper-panel button.pressed, #dev-panel button.pressed {
            transform: scale(0.86) !important;
            transition: transform 0.07s ease !important;
        }
        #ai-helper-panel button.jelly-pop, #dev-panel button.jelly-pop {
            animation: ui-btn-jelly-pop 0.5s cubic-bezier(0.22, 1, 0.36, 1);
        }
        @keyframes ui-btn-jelly-pop {
            0%   { transform: scale(0.86); }
            45%  { transform: scale(1.08); }
            70%  { transform: scale(0.96); }
            100% { transform: scale(1); }
        }
        /* 2. 开关液态小球（overshoot + 按压拉伸） */
        #ai-helper-panel.fun-jelly-switch .switch-wrap .switch-track .switch-knob,
        #dev-panel.fun-jelly-switch .switch-wrap .switch-track .switch-knob {
            transition: left 0.28s cubic-bezier(0.34, 1.56, 0.64, 1), transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);
        }
        #ai-helper-panel.fun-jelly-switch .switch-wrap:active .switch-track .switch-knob,
        #dev-panel.fun-jelly-switch .switch-wrap:active .switch-track .switch-knob {
            transform: scaleX(1.35) scaleY(0.8);
        }
        /* 3. 面板撞墙压缩回弹 */
        #ai-helper-panel.squash, #dev-panel.squash {
            animation: ui-panel-squash 0.28s cubic-bezier(0.22, 1, 0.36, 1);
        }
        @keyframes ui-panel-squash {
            0%   { transform: scale(1, 1); }
            30%  { transform: scale(0.96, 1.05); }
            60%  { transform: scale(1.03, 0.96); }
            100% { transform: scale(1, 1); }
        }
        /* 4. 水球模式（长按标题栏触发）：面板变果冻水晶球 */
        #ai-helper-panel.water-ball {
            width: 96px !important;
            height: 96px !important;
            padding: 0 !important;
            border-radius: 50% !important;
            overflow: visible !important;
            cursor: grab;
            background: linear-gradient(135deg, rgba(120,200,255,0.9) 0%, rgba(24,144,255,0.92) 45%, rgba(0,76,153,0.95) 100%);
            box-shadow: 0 0 0 1px rgba(255,255,255,0.35), 0 12px 40px rgba(24,144,255,0.45), inset 0 -8px 16px rgba(0,0,0,0.15), inset 0 6px 10px rgba(255,255,255,0.4);
            animation: ui-water-ball-pulse 2.4s ease-in-out infinite;
        }
        @keyframes ui-water-ball-pulse {
            0%, 100% { transform: scale(1); border-radius: 50% 50% 50% 50% / 50% 50% 50% 50%; }
            30%      { transform: scale(1.05, 0.97); border-radius: 46% 54% 48% 52% / 54% 46% 52% 48%; }
            60%      { transform: scale(0.98, 1.04); border-radius: 54% 46% 52% 48% / 46% 54% 48% 52%; }
        }
        #ai-helper-panel .water-ball-core {
            display: none;
        }
        #ai-helper-panel.water-ball > * { display: none !important; }
        #ai-helper-panel.water-ball .water-ball-core {
            display: flex !important;
            position: absolute;
            inset: 0;
            align-items: center;
            justify-content: center;
            font-size: 44px;
            filter: drop-shadow(0 4px 8px rgba(0,0,0,0.2));
            animation: ui-water-core-float 2.4s ease-in-out infinite;
        }
        @keyframes ui-water-core-float {
            0%, 100% { transform: translateY(0) rotate(-6deg); }
            50%      { transform: translateY(-6px) rotate(6deg); }
        }
        #ai-helper-panel.water-ball #panel-highlight { opacity: 1 !important; }
        /* 5. 拖拽粒子尾迹 */
        #ui-particle-layer {
            position: fixed; inset: 0;
            pointer-events: none;
            z-index: 9999998;
            overflow: hidden;
        }
        #ui-particle-layer .uip {
            position: absolute;
            border-radius: 50%;
            pointer-events: none;
            animation: ui-particle-fly var(--dur, 0.7s) cubic-bezier(0.2, 0.6, 0.4, 1) forwards;
        }
        @keyframes ui-particle-fly {
            0%   { transform: translate(0, 0) scale(1); opacity: var(--o, 0.9); }
            100% { transform: translate(var(--dx, 0px), var(--dy, 0px)) scale(0); opacity: 0; }
        }
        /* 乳白磨砂：保留鼠标倾斜与 Tab 滑块，压低其他视觉噪声。 */
        #ai-helper-panel.panel-glass, #dev-panel.panel-glass {
            background: rgba(248, 250, 253, calc(0.72 * var(--panel-opacity, 1)));
            backdrop-filter: blur(var(--glass-blur, 28px)) saturate(125%);
            -webkit-backdrop-filter: blur(var(--glass-blur, 28px)) saturate(125%);
            border: 1px solid rgba(255,255,255,0.92);
            box-shadow: 0 12px 36px rgba(28,42,66,0.12), 0 0 0 1px rgba(28,42,66,0.06);
            color: #273244;
        }
        /* 拖动浮层时暂停背景采样，避免文字底图在合成层重绘中闪烁。 */
        #ai-helper-panel.panel-glass:not(.mini):not(.water-ball), #dev-panel.panel-glass {
            padding: 16px;
            border-radius: 16px;
            --panel-radius: 16px;   /* 【2.5.22】同步描述边环，与面板圆角保持一致 */
        }
        /* 与主面板共用外观过渡；文字布局属性也必须有可插值的起止值。 */
        #dev-panel { box-sizing: border-box; }
        #dev-panel .dev-head {
            line-height: 1.4; letter-spacing: 0; font-weight: 600;
            transition: padding 0.35s ease, font-size 0.35s ease, letter-spacing 0.35s ease, color 0.35s ease;
        }
        #dev-panel .item {
            line-height: 1.4; gap: 0;
            transition: padding 0.35s ease, font-size 0.35s ease, line-height 0.35s ease, gap 0.35s ease;
        }
        #ai-helper-panel.panel-glass .head, #dev-panel.panel-glass .dev-head {
            margin-bottom: 12px;
            padding-bottom: 12px;
            border-bottom-color: rgba(28,42,66,0.07);
        }
        #ai-helper-panel.panel-glass .head span, #dev-panel.panel-glass .dev-head {
            font-size: 14px;
            font-weight: 600;
            letter-spacing: 0.2px;
            color: #273244;
        }
        #ai-helper-panel.panel-glass .item, #dev-panel.panel-glass .item {
            margin: 8px 0;
            gap: 10px;
            font-size: 12px;
            line-height: 1.6;
        }
        #dev-panel.panel-glass #tab-ui .item .item { padding: 4px 0; }
        #ai-helper-panel.panel-glass button:not(.panel-tab):not(.intro-sub-tab),
        #dev-panel.panel-glass button:not(.dev-tab-btn) {
            border-radius: 8px;
            box-shadow: none;
            transition: background 150ms ease, transform 120ms ease;
        }
        #ai-helper-panel.panel-glass button:hover, #dev-panel.panel-glass button:hover {
            transform: none;
        }
        #ai-helper-panel.panel-glass button:active, #dev-panel.panel-glass button:active {
            transform: scale(0.97);
        }
        #ai-helper-panel.panel-glass .panel-tabs, #ai-helper-panel.panel-glass .intro-sub-tabs,
        #dev-panel.panel-glass .dev-tabs { background: rgba(28,42,66,0.045); }
        #ai-helper-panel.panel-glass .panel-tab.active, #dev-panel.panel-glass .dev-tab-btn.active {
            color: #fff;
            transform: none;
        }
        #ai-helper-panel.panel-glass .panel-tab-indicator, #dev-panel.panel-glass .dev-tab-indicator {
            box-shadow: 0 2px 5px rgba(24,144,255,0.18);
        }
        #ai-helper-panel.panel-glass input[type="text"], #dev-panel.panel-glass textarea {
            background: rgba(255,255,255,0.8);
            border-color: rgba(28,42,66,0.1);
        }
        #ai-helper-panel.panel-glass #test-api-btn,
        #ai-helper-panel.panel-glass #buy-btn,
        #ai-helper-panel.panel-glass #contact-btn,
        #ai-helper-panel.panel-glass #dev-toggle-btn {
            background: #e9eff7 !important;
            color: #45617f !important;
        }
        #ai-helper-panel .panel-tab-track, #dev-panel .dev-tab-track,
        #dev-panel .dev-ui-sub-track { align-items: flex-start; }
        /* 导航和内容共用一个透视平面，内部 carousel 继续各自裁切。 */
        #ai-helper-panel .panel-depth-layer, #dev-panel .panel-depth-layer {
            display: flex;
            flex-direction: column;
            min-width: 0;
            transition: transform 0.18s ease-out;
        }
        #ai-helper-panel .head > span, #dev-panel .dev-head > span {
            transition: translate 0.18s ease-out, transform 0.18s ease-out;
        }
        @media (hover: hover) and (prefers-reduced-motion: no-preference) {
            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging),
            #dev-panel.panel-glass:not(.dragging):not(.dev-morphing) {
                box-shadow: calc(var(--depth-x, 0) * -5px) calc(12px - var(--depth-y, 0) * 4px) 36px rgba(28,42,66,0.12),
                    0 0 0 1px rgba(28,42,66,0.06);
            }
            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging) .head > span,
            #dev-panel.panel-glass:not(.dragging):not(.dev-morphing) .dev-head > span {
                translate: calc(var(--depth-x, 0) * 2.5px) calc(var(--depth-y, 0) * 2.5px);
            }
            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging) .head > span,
            #dev-panel.panel-glass:not(.dragging):not(.dev-morphing) .dev-head > span,
            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging) .panel-depth-layer,
            #dev-panel.panel-glass:not(.dragging):not(.dev-morphing) .panel-depth-layer {
                transform: perspective(1000px) rotateX(calc(var(--depth-y, 0) * -2.6deg)) rotateY(calc(var(--depth-x, 0) * 3.2deg));
            }
        }
        #ai-helper-panel button:focus-visible, #dev-panel button:focus-visible,
        #ai-helper-panel .switch-wrap:has(input:focus-visible), #dev-panel .switch-wrap:has(input:focus-visible) {
            outline: 2px solid #1890ff;
            outline-offset: 3px;
        }
    `);

    // ============================ 工具函数 ============================
    const utils = {
        resetPanelDepth: function(panel) {
            panel.style.setProperty('--depth-x', 0);
            panel.style.setProperty('--depth-y', 0);
            const highlight = panel.querySelector('#panel-highlight, .dev-highlight');
            if (highlight) highlight.style.opacity = '0';
        },

        bindPanelDepth: function(panel) {
            const highlight = panel.querySelector('#panel-highlight, .dev-highlight');
            const motion = window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)');
            let frame = null, clientX = 0, clientY = 0;
            const reset = () => {
                if (frame !== null) cancelAnimationFrame(frame);
                frame = null;
                utils.resetPanelDepth(panel);
            };
            panel.addEventListener('mousemove', event => {
                clientX = event.clientX;
                clientY = event.clientY;
                if (frame !== null) return;
                frame = requestAnimationFrame(() => {
                    frame = null;
                    if (!motion.matches || !currentConfig.depthStrength || !panel.classList.contains('panel-glass')
                        || panel.matches('.mini, .water-ball, .dragging, .dev-morphing')
                        || panel.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) {
                        reset();
                        return;
                    }
                    const rect = panel.getBoundingClientRect();
                    const x = clientX - rect.left, y = clientY - rect.top;
                    const normalized = (position, size) => Math.max(-1, Math.min(1, position / size * 2 - 1)) * currentConfig.depthStrength / 100;
                    panel.style.setProperty('--depth-x', normalized(x, rect.width));
                    panel.style.setProperty('--depth-y', normalized(y, rect.height));
                    highlight.style.opacity = '1';
                    highlight.style.left = (x - highlight.offsetWidth / 2) + 'px';
                    highlight.style.top = (y - highlight.offsetHeight / 2) + 'px';
                });
            });
            ['mouseleave', 'mousedown', 'keydown', 'focusin'].forEach(event => panel.addEventListener(event, reset));
            motion.addEventListener('change', reset);
        },
        similarity: function(s1, s2) {
            if (!s1 || !s2) return 0;
            if (s1 === s2) return 1;
            const s1Lower = s1.toLowerCase();
            const s2Lower = s2.toLowerCase();
            if (s1Lower.includes(s2Lower) || s2Lower.includes(s1Lower)) return 0.9;
            const matrix = [];
            for (let i = 0; i <= s1Lower.length; i++) matrix[i] = [i];
            for (let j = 0; j <= s2Lower.length; j++) matrix[0][j] = j;
            for (let i = 1; i <= s1Lower.length; i++) {
                for (let j = 1; j <= s2Lower.length; j++) {
                    const cost = s1Lower[i-1] === s2Lower[j-1] ? 0 : 1;
                    matrix[i][j] = Math.min(matrix[i-1][j] + 1, matrix[i][j-1] + 1, matrix[i-1][j-1] + cost);
                }
            }
            return 1 - matrix[s1Lower.length][s2Lower.length] / Math.max(s1Lower.length, s2Lower.length);
        },
        fuzzyMatchIndex: function(options, answers, matchRate = 0.6) {
            const matchArr = [];
            if (!answers || !Array.isArray(answers)) return matchArr;
            answers.forEach(answer => {
                options.forEach((option, index) => {
                    if (this.similarity(option.text || option, answer) > matchRate && !matchArr.includes(index)) matchArr.push(index);
                });
            });
            return matchArr;
        },
        wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
        removeHtml: html => html ? html.replace(/<[^>]*>/g, '') : '',
        cleanText: text => text ? text.replace(/\s+/g, ' ').trim() : '',
        clickAndVerify: async function(option) {
            if (!option || !option.element) return false;
            option.element.click();
            for (let i = 0; i < 10; i++) {
                await this.wait(100);
                const isCheckedClass = option.element.className.includes('-checked');
                const isInputChecked = option.inputElement && option.inputElement.checked;
                if (isCheckedClass || isInputChecked) {
                    return true;
                }
                if (i === 2) {
                    option.element.click();
                    if (option.inputElement) {
                        option.inputElement.click();
                    }
                }
            }
            return false;
        },
        log: (...args) => { if (currentConfig.debugMode) console.log(`[${SCRIPT_INFO.name}]`, ...args); },
        showMessage: function(message, type = 'info', duration = 3000) {
            const colors = { success: '#52c41a', error: '#ff4d4f', warning: '#faad14', info: '#1890ff' };
            const msgDiv = document.createElement('div');
            msgDiv.className = 'ai-toast';
            msgDiv.style.background = colors[type] || colors.info;
            msgDiv.innerHTML = message;
            // 垂直堆叠：统计当前可见提示数，每条下移52px
            const existing = document.querySelectorAll('.ai-toast:not(.ai-toast-out)').length;
            msgDiv.style.top = (20 + existing * 52) + 'px';
            document.body.appendChild(msgDiv);
            const ttl = (type === 'error' || type === 'warning') ? (duration || 5000) : (duration || 3000);
            setTimeout(() => {
                msgDiv.classList.add('ai-toast-out');
                msgDiv.style.animation = 'slideOut 0.3s cubic-bezier(0.22, 1, 0.36, 1) forwards';
                setTimeout(() => msgDiv.remove(), 300);
            }, ttl);
        },
        // 大号居中的醒目提示（半透明遮罩 + 大字主文案 + 可选小字副文案），
        // 常驻显示，点击屏幕任意处关闭（不自动消失）。
        showBigNotice: function(message, subtitle, type = 'success', dismissible = true) {
            const colors = { success: '#52c41a', error: '#ff4d4f', warning: '#faad14', info: '#1890ff' };
            const overlay = document.createElement('div');
            overlay.style.cssText = 'position:fixed;inset:0;z-index:10000002;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);';
            const box = document.createElement('div');
            box.style.cssText = `background:${colors[type] || colors.success};color:#fff;padding:40px 64px;border-radius:18px;box-shadow:0 16px 60px rgba(0,0,0,0.45);text-align:center;user-select:none;max-width:90vw;`;
            const big = document.createElement('div');
            big.style.cssText = 'font-size:32px;font-weight:700;line-height:1.4;';
            big.textContent = message;
            box.appendChild(big);
            if (subtitle) {
                const small = document.createElement('div');
                small.style.cssText = 'margin-top:14px;font-size:15px;font-weight:400;opacity:0.9;line-height:1.5;';
                small.textContent = subtitle;
                box.appendChild(small);
            }
            box.animate([{ transform: 'scale(0.5)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' });
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            if (dismissible) overlay.addEventListener('click', () => {
                box.animate([{ transform: 'scale(1.05)', opacity: 1 }, { transform: 'scale(1.05)', opacity: 0 }], { duration: 250, easing: 'ease' }).onfinish = () => overlay.remove();
            });
            return overlay;
        },
        findSubmitButton: function(popup) {
            const submitSelectors = ['.ant-modal-footer .ant-btn-primary', '.ant-modal-footer button:last-child', 'button.ant-btn-primary', 'button:contains("提交")', 'button:contains("确定")'];
            let submitBtn = null;
            for (const selector of submitSelectors) {
                try {
                    submitBtn = popup.querySelector(selector);
                    if (submitBtn && !submitBtn.disabled && submitBtn.offsetParent) break;
                } catch (e) {}
            }
            if (!submitBtn) {
                const allButtons = popup.querySelectorAll('button');
                for (const btn of allButtons) {
                    if ((btn.textContent.includes('提交') || btn.textContent.includes('确定')) && !btn.disabled && btn.offsetParent) { submitBtn = btn; break; }
                }
            }
            return submitBtn;
        },
        triggerButtonClick: function(btn) {
            if (!btn) return false;
            try {
                btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
                btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
                btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                btn.click();
                return true;
            } catch (e) { return false; }
        },
        // 果冻按钮：mousedown 压扁 / mouseup 欠阻尼回弹 / 中途取消恢复
        jellyPress: function(btn) {
            if (!btn) return;
            const down = () => {
                if (!currentConfig.funJelly) return;
                btn.classList.remove('jelly-pop');
                btn.classList.add('pressed');
            };
            const up = () => {
                btn.classList.remove('pressed');
                if (!currentConfig.funJelly) return;
                btn.classList.add('jelly-pop');
                setTimeout(() => btn.classList.remove('jelly-pop'), 520);
            };
            const cancel = () => {
                btn.classList.remove('pressed');
            };
            btn.addEventListener('mousedown', down);
            btn.addEventListener('mouseup', up);
            btn.addEventListener('mouseleave', cancel);
            return { down, up, cancel };
        },
        // 拖拽粒子尾迹（快速甩面板时撒粒子）
        emitParticles: function(x, y, count) {
            if (!currentConfig.funParticles) return;
            const layer = utils.ensureParticleLayer();
            count = Math.max(1, Math.min(48, count || 0));
            const colors = ['#1890ff', '#40a9ff', '#69c0ff', '#91d5ff', '#bae7ff'];
            for (let i = 0; i < count; i++) {
                const p = document.createElement('span');
                p.className = 'uip';
                const size = 4 + Math.random() * 8;
                const angle = Math.random() * Math.PI * 2;
                const dist = 30 + Math.random() * 80;
                const dur = 0.5 + Math.random() * 0.5;
                p.style.left = (x - size / 2) + 'px';
                p.style.top = (y - size / 2) + 'px';
                p.style.width = size + 'px';
                p.style.height = size + 'px';
                p.style.background = colors[(Math.random() * colors.length) | 0];
                p.style.setProperty('--dx', (Math.cos(angle) * dist) + 'px');
                p.style.setProperty('--dy', (Math.sin(angle) * dist) + 'px');
                p.style.setProperty('--dur', dur + 's');
                p.style.setProperty('--o', (0.6 + Math.random() * 0.4).toFixed(2));
                layer.appendChild(p);
                setTimeout(() => p.remove(), dur * 1000 + 100);
            }
        },
        ensureParticleLayer: function() {
            let layer = document.getElementById('ui-particle-layer');
            if (!layer) {
                layer = document.createElement('div');
                layer.id = 'ui-particle-layer';
                document.body.appendChild(layer);
            }
            return layer;
        },
        // 面板抛掷 + 撞墙回弹循环：松手后按末速度继续滑行/撞墙/回弹直到静止
        launchPanelPhysics: function(panel, getVx, getVy) {
            if (!currentConfig.funInertia) return;
            if (panel.dataset.__physicsRunning === '1') return;
            const vinit = Math.hypot(getVx(), getVy());
            if (vinit < 40) return; // 太慢直接吸附位置，不玩物理

            panel.dataset.__physicsRunning = '1';
            const W = window.innerWidth, H = window.innerHeight;
            let vx = getVx(), vy = getVy();
            let fx = panel.offsetLeft, fy = panel.offsetTop;
            const REST_SCALE = 0.22;   // 每次撞墙速度保留系数
            const FRICTION = 0.94;     // 每帧空气摩擦，低速时快速停下
            const SPEED_EPS = 40;      // 低于此速度即停止（px/s）
            let lastT = performance.now();

            const step = (now) => {
                // 用户在物理循环中重新按住拖动 → 交给拖拽逻辑接管
                if (panel.dataset.__physicsRunning !== '1') return;
                const dt = Math.min(0.032, (now - lastT) / 1000);
                lastT = now;
                const pw = panel.offsetWidth, ph = panel.offsetHeight;

                // 记录反弹前速度，用于撞墙装惯性/碰撞点计算
                const preVx = vx, preVy = vy;
                fx += preVx * dt;
                fy += preVy * dt;
                panel.style.left = fx + 'px';
                panel.style.top = fy + 'px';
                panel.style.right = 'auto';

                let hit = false, hitX = null, hitY = null, impactSpeed = Math.hypot(preVx, preVy);
                if (fx <= 0 && preVx < 0) { fx = 0; vx = -preVx * REST_SCALE; hit = true; hitX = 0; hitY = fy + ph * 0.5; }
                else if (fx + pw >= W && preVx > 0) { fx = W - pw; vx = -preVx * REST_SCALE; hit = true; hitX = W - pw; hitY = fy + ph * 0.5; }
                else if (fx <= 0) { fx = 0; vx = 0; }
                else if (fx + pw >= W) { fx = W - pw; vx = 0; }
                if (fy <= 0 && preVy < 0) { fy = 0; vy = -preVy * REST_SCALE; hit = true; if (hitX === null) { hitX = fx + pw * 0.5; hitY = 0; } }
                else if (fy + ph >= H && preVy > 0) { fy = H - ph; vy = -preVy * REST_SCALE; hit = true; if (hitX === null) { hitX = fx + pw * 0.5; hitY = H - ph; } }
                else if (fy <= 0) { fy = 0; vy = 0; }
                else if (fy + ph >= H) { fy = H - ph; vy = 0; }

                // 撞墙粒子：撞击速度越快撒越多（100px/s 起撒，最多 48 粒）
                if (hit && impactSpeed >= 100) {
                    const n = Math.min(48, Math.round((impactSpeed - 90) / 12));
                    if (n > 0) utils.emitParticles(hitX, hitY, n);
                }

                // 空气摩擦：防止低速时漂移过久
                vx *= FRICTION;
                vy *= FRICTION;

                if (hit && Math.hypot(vx, vy) > SPEED_EPS) {
                    panel.style.left = fx + 'px';
                    panel.style.top = fy + 'px';
                    panel.classList.remove('squash');
                    void panel.offsetWidth; // 强制 reflow 重启动画
                    panel.classList.add('squash');
                }

                if (Math.hypot(vx, vy) < SPEED_EPS) {
                    panel.style.left = fx + 'px';
                    panel.style.top = fy + 'px';
                    panel.dataset.__physicsRunning = '';
                    panel.classList.remove('squash');
                    return;
                }
                requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
        },
        isInteractiveEl: function(e) {
            const el = e && e.target;
            if (!el || !(el instanceof Element)) return false;
            return !!el.closest('input, button, textarea, select, label, a, [data-tab], [data-goods]');
        },
        // 橡皮筋阻尼：超出边界后越拖阻力越大，位移渐进逼近软上限（真正的弹簧手感）
        // 边界处 1:1 跟手，拖得越远增幅越小，最终饱和在 OVER 像素内；OVER=0 时硬边界（不可越界）
        rubberBand: function(value, min, max) {
            const OVER = Math.max(0, Number(currentConfig.tabRubberBand) || 0);
            if (OVER === 0) return Math.min(max, Math.max(min, value));
            if (value < min) return min - OVER * (1 - Math.exp(-(min - value) / OVER));
            if (value > max) return max + OVER * (1 - Math.exp(-(value - max) / OVER));
            return value;
        },
        // 弹簧软硬 K：auto 模式与 OVER 物理联动（软=远+慢，硬=近+快）；manual 模式读独立滑条
        springK: function() {
            if (currentConfig.tabSpringMode === 'manual') {
                return Math.max(0.02, Math.min(1, Number(currentConfig.tabSpringK) || 0.25));
            }
            const OVER = Math.max(0, Number(currentConfig.tabRubberBand) || 0);
            return 1 / (1 + OVER / 120);
        },
        // 弹簧跟随器：模拟「恒定拉力 + 理想弹簧 + 粘性阻尼」——位移朝目标逐帧逼近，
        // 剩余位移 e 指数衰减（越来越短），最终停在目标（= 力平衡点），不再线性跟手。
        // applyScore: 每帧把当前显示位移写回 DOM（如 indicator.style.left）
        createSpringFollower: function(applyScore) {
            const EPS = 0.35; // 收敛阈值（px），小于该值直接吸附到目标
            let target = null, value = null, rafId = null;
            const loop = () => {
                rafId = null;
                const diff = target - value;
                const K = utils.springK();   // 每帧实时读取（滑条可动态调）
                if (Math.abs(diff) < EPS) {
                    value = target;          // 收敛：精确归位
                } else {
                    value += diff * K;       // 剩余位移按比例衰减（指数逼近，恒定拉力+阻尼的解）
                }
                applyScore(value);
                if (value !== target) rafId = requestAnimationFrame(loop);
            };
            return {
                reset: function (v) {
                    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
                    target = value = v;
                },
                seek: function (t) {
                    target = t;
                    if (rafId === null) rafId = requestAnimationFrame(loop);
                },
                stop: function () {
                    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
                }
            };
        }
    };

    // ============================ 日志系统 ============================
    const Logger = {
        MAX_ENTRIES: 100,
        buffer: [],

        add: function(type, message, detail) {
            const entry = {
                time: new Date().toLocaleTimeString(),
                type: type,        // 'info' | 'success' | 'error' | 'ai' | 'milestone'
                message: message,
                detail: detail || null  // 详细模式下才展示的附加内容
            };
            this.buffer.push(entry);
            if (this.buffer.length > this.MAX_ENTRIES) {
                this.buffer.shift(); // 丢弃最旧的
            }
            // 同步刷到答题面板的日志文本框（AnswerWindow 尚未初始化时静默跳过，防 TDZ）
            try { AnswerWindow.pushLog(); } catch (e) { /* 启动早期还没建窗口 */ }
            // 同时输出到控制台（debug模式）
            if (currentConfig.debugMode) {
                const prefix = { ai: '🤖', milestone: '◆', success: '✅', error: '❌', info: 'ℹ️' }[type] || '·';
                console.log(`[LOG ${entry.time}] ${prefix} ${message}`, detail || '');
            }
        },

        // 里程碑记录（精简模式下显示）
        milestone: function(msg) { this.add('milestone', msg); },

        // AI对话记录（详细模式下显示）
        ai: function(msg, detail) { this.add('ai', msg, detail); },

        // 获取日志文本
        getText: function() {
            if (this.buffer.length === 0) return '暂无日志';
            return this.buffer.map(e => {
                const prefix = { ai: '[AI]', milestone: '[·]', success: '[✓]', error: '[✗]', info: '[i]' }[e.type] || '[·]';
                let line = `${e.time} ${prefix} ${e.message}`;
                if (currentConfig.logDetail && e.detail) {
                    line += '\n' + e.detail.split('\n').map(l => '    ' + l).join('\n');
                }
                return line;
            }).join('\n');
        },

        clear: function() { this.buffer = []; }
    };

    const AccountGuard = {
        account: '',
        resetting: false,
        check: function() {
            if (this.resetting) return true;
            const current = String(AuthService.getCurrentAccountId() || '').trim();
            if (!current) return false;
            const previous = String(GM_getValue('scriptAccountId', '') || '');
            if (previous && previous !== current) {
                this.resetting = true;
                GM_listValues().forEach(key => GM_deleteValue(key));
                GM_setValue('scriptAccountId', current);
                location.reload();
                return true;
            }
            if (this.account && this.account !== current) {
                this.resetting = true; // 另一标签页已重置存储，本页仍需丢弃旧账号的内存状态。
                location.reload();
                return true;
            }
            if (!previous) GM_setValue('scriptAccountId', current);
            this.account = current;
            return false;
        }
    };

    // ============================ 授权服务（卡密验证/答题代理） ============================
    const AuthService = {
        // 从页面提取当前登录账号标识（学号）：localStorage 的 pro__Login_Userinfo
        getCurrentAccountId: function() {
            try {
                const raw = localStorage.getItem('pro__Login_Userinfo');
                if (raw) {
                    const parsed = JSON.parse(raw);
                    const info = (parsed && parsed.value) || parsed;
                    return info.username || info.workNo || info.id || '';
                }
            } catch (e) {}
            return '';
        },
        // 设备指纹（本地持久化，激活时携带）
        getDeviceFp: function() {
            let fp = GM_getValue('deviceFp', '');
            if (!fp) {
                fp = 'dev-' + Math.random().toString(36).slice(2, 10);
                GM_setValue('deviceFp', fp);
            }
            return fp;
        },
        getCachedStatus: function() {
            try { return JSON.parse(currentConfig.authStatus) || null; } catch (e) { return null; }
        },
        setCachedStatus: function(status) {
            currentConfig.authStatus = JSON.stringify(status || {});
            GM_setValue('authStatus', currentConfig.authStatus);
            if (ControlPanel.updateAnswerAccess) ControlPanel.updateAnswerAccess();
        },
        // 【2.8.3】当前登录账号 vs 卡密绑定账号 是否不一致。
        // 为什么需要：本地缓存的 cardKey / authStatus 是按浏览器持久化的，不含账号维度；
        // 换账号登录后刷新，面板仍会显示上一个账号那张卡的「已激活 + 余额」，
        // 而服务端 /api/answer、/api/activate 是按「卡密绑定账号」校验的，
        // 于是直接回 ACCOUNT_MISMATCH「该卡密已绑定其他账号」——用户看到的就是这句莫名提示。
        // 这里提前在客户端判定，把「卡密是别人的」讲清楚。
        // 返回 null 表示无冲突或信息不足（额度型、缓存无 account_id、未取到当前账号）。
        accountMismatch: function() {
            const st = this.getCachedStatus();
            if (!st || !st.card_key || st.card_key !== currentConfig.cardKey.trim()) return null;
            if (st.type !== 'bind') return null;
            const cached = String(st.account_id == null ? '' : st.account_id).trim();   // 卡密绑定账号
            const current = String(this.getCurrentAccountId() || '').trim();            // 页面当前登录账号
            if (!cached || !current || cached === current) return null;
            return { cached: cached, current: current };
        },
        // 【3.4.4】计费作用域哈希。
        // ⚠️ crypto.subtle 只在「安全上下文」存在：HTTPS 或 localhost。
        //    华北电力 ncepu 是纯 http（8802），crypto.subtle === undefined，
        //    原写法 crypto.subtle.digest(...) 直接抛
        //    「Cannot read properties of undefined (reading 'digest')」，
        //    而它又是一键完成流程里最早 await 的一步 ⇒ 整个流程第一步就死，
        //    界面只剩「全课自动答题异常」，什么都抓不到。
        //    老站 sa.ycit.edu.cn 是 https，所以这个坑一直没暴露。
        // 修法：无 subtle 时回落到纯 JS 的 SHA-256（同一算法、同一输出），
        //       保证 HTTP 站点与 HTTPS 站点算出同一个 paidFor，不会误判存货。
        billingScope: async function(graphId) {
            const seed = JSON.stringify([
                currentConfig.cardKey.trim(),
                this.getCurrentAccountId(),
                String(graphId)
            ]);
            const bytes = new TextEncoder().encode(seed);
            let hex = '';
            try {
                if (typeof crypto !== 'undefined' && crypto && crypto.subtle && crypto.subtle.digest) {
                    const digest = await crypto.subtle.digest('SHA-256', bytes);
                    hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
                }
            } catch (e) { /* 落到下面的纯 JS 实现 */ }
            if (!hex) hex = this.sha256Hex(bytes);
            return hex;
        },
        // 纯 JS SHA-256（FIPS 180-4）。仅用于非安全上下文回落，输出与 crypto.subtle 一致。
        sha256Hex: function(bytes) {
            const K = [
                0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
                0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
                0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
                0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
                0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
                0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
                0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
                0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
            ];
            const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
            const rotr = (x, n) => (x >>> n) | (x << (32 - n));
            const len = bytes.length;
            const withPad = new Uint8Array((((len + 9) >> 6) + 1) << 6);
            withPad.set(bytes);
            withPad[len] = 0x80;
            const bitLen = len * 8;
            // 长度写在最后 8 字节（高 4 字节在 len<2^32 时恒 0）
            withPad[withPad.length - 4] = (bitLen >>> 24) & 0xff;
            withPad[withPad.length - 3] = (bitLen >>> 16) & 0xff;
            withPad[withPad.length - 2] = (bitLen >>> 8) & 0xff;
            withPad[withPad.length - 1] = bitLen & 0xff;
            const w = new Array(64);
            for (let i = 0; i < withPad.length; i += 64) {
                for (let t = 0; t < 16; t++) {
                    const j = i + t * 4;
                    w[t] = ((withPad[j] << 24) | (withPad[j+1] << 16) | (withPad[j+2] << 8) | withPad[j+3]) | 0;
                }
                for (let t = 16; t < 64; t++) {
                    const s0 = rotr(w[t-15],7) ^ rotr(w[t-15],18) ^ (w[t-15] >>> 3);
                    const s1 = rotr(w[t-2],17) ^ rotr(w[t-2],19) ^ (w[t-2] >>> 10);
                    w[t] = (w[t-16] + s0 + w[t-7] + s1) | 0;
                }
                let [a,b,c,d,e,f,g,h] = H;
                for (let t = 0; t < 64; t++) {
                    const S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
                    const ch = (e & f) ^ (~e & g);
                    const t1 = (h + S1 + ch + K[t] + w[t]) | 0;
                    const S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
                    const maj = (a & b) ^ (a & c) ^ (b & c);
                    const t2 = (S0 + maj) | 0;
                    h = g; g = f; f = e; e = (d + t1) | 0;
                    d = c; c = b; b = a; a = (t1 + t2) | 0;
                }
                H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0;
                H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
                H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0;
                H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
            }
            return H.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
        },
        // 本地缓存是否还有余额（用于区分「余额不足」与「上游失效」）
        hasBalance: function() {
            const st = this.getCachedStatus();
            if (!st) return false;
            const b = st.balance_cent;
            return typeof b === 'number' && b > 0;
        },
        // 上游类失败错误码：服务端侧问题（上游未配置/禁用/调用失败），与用户余额无关
        isUpstreamFailure: function(code) {
            return code === 'UPSTREAM_ERROR' || code === 'UPSTREAM_DISABLED' || code === 'SERVER_NOT_CONFIGURED';
        },
        cardFailure: function(code, message) {
            const titles={INSUFFICIENT_BALANCE:'卡密余额不足',CARD_NOT_FOUND:'卡密不存在或已移除',CARD_DISABLED:'卡密已禁用',CARD_EXPIRED:'卡密已过期',ACCOUNT_MISMATCH:'卡密已绑定其他账号',CARD_NOT_ACTIVATED:'卡密尚未激活',CARD_REQUIRED:'请先填写卡密',ACCOUNT_REQUIRED:'尚未取得当前账号'};
            if (!titles[code]) return false;
            if (!this.cardFailureNotice || !this.cardFailureNotice.isConnected) {
                this.cardFailureNotice=utils.showBigNotice(titles[code], (message||'授权校验未通过。')+'\n请在授权页激活有效卡密，或点击“查看余额”；已获取答案保留。', 'error');
            }
            return true;
        },
        // POST 封装（GM_xmlhttpRequest，绕过 CORS）
        request: function(path, body, timeout = 15000) {
            return new Promise((resolve) => {
                GM_xmlhttpRequest({
                    method: 'POST',
                    url: currentConfig.authServerUrl.replace(/\/+$/, '') + path,
                    headers: { 'Content-Type': 'application/json' },
                    data: JSON.stringify(body),
                    timeout,
                    onload: (res) => {
                        try {
                            const data=JSON.parse(res.responseText);
                            if (!data.success && path.startsWith('/api/answer') && body.card_key===currentConfig.cardKey.trim() && this.cardFailure(data.code,data.msg)) {
                                if (ExamBatchProcessor.running) ExamBatchProcessor.stopForInsufficientBalance(data.msg,data.code);
                            }
                            resolve(data);
                        }
                        catch (e) { resolve({ success: false, code: 'BAD_RESPONSE', msg: '服务响应解析失败' }); }
                    },
                    onerror: () => resolve({ success: false, code: 'NETWORK_ERROR', msg: '无法连接授权服务，请检查服务器地址' }),
                    // 【2.5.9】超时不再并入 NETWORK_ERROR：单独标 TIMEOUT 并带上等待秒数，
                    // 这样它就不会被当成"可重试的网络抖动"原样重发同一批（最坏白等 216 秒）
                    ontimeout: () => resolve({ success: false, code: 'TIMEOUT', msg: `授权服务超时（等待 ${Math.round(timeout / 1000)} 秒无响应）` })
                });
            });
        },
        // 激活卡密
        activate: async function() {
            const cardKey = currentConfig.cardKey.trim();
            if (!cardKey) { utils.showMessage('请先填入卡密', 'warning'); return false; }
            const accountId = this.getCurrentAccountId();
            utils.showMessage('正在激活卡密...', 'info');
            const res = await this.request('/api/activate', {
                card_key: cardKey, account_id: accountId, device_fp: this.getDeviceFp()
            });
            if (currentConfig.cardKey.trim() !== cardKey) return false;
            if (res.success) {
                this.setCachedStatus(res.data);
                ExamBatchProcessor.recoverAuthorization();
                Logger.milestone(`卡密激活成功：类型=${res.data.type} 余额=${res.data.balance_cent}分`);
                utils.showMessage('✅ 卡密激活成功', 'success');
                return true;
            } else {
                this.cardFailure(res.code, res.msg);
                utils.showMessage('激活失败：' + res.msg, 'error');
                Logger.add('error', '卡密激活失败', res.code + ' - ' + res.msg);
                return false;
            }
        },
        // 实时刷新卡密状态
        refreshStatus: async function() {
            const cardKey = currentConfig.cardKey.trim();
            if (!cardKey) return null;
            if (authStatusRequest && authStatusRequest.cardKey===cardKey) return authStatusRequest;
            const request=this.request('/api/status',{card_key:cardKey}).then(res=>{
                if(currentConfig.cardKey.trim()!==cardKey)return null;
                if(res.success){this.setCachedStatus(res.data);ExamBatchProcessor.recoverAuthorization();return res.data;}
                this.cardFailure(res.code,res.msg);return null;
            }).finally(()=>{if(authStatusRequest===request)authStatusRequest=null;});
            request.cardKey=cardKey;authStatusRequest=request;return request;
        },
        // 答题前只使用本地状态预检；/api/answer 仍会执行最终授权和余额校验。
        ensureReady: function(paid = false) {
            const result=this.checkReady(paid);
            if(!result.ok){
                const code=result.code||(/余额|额度不足/.test(result.error)?'INSUFFICIENT_BALANCE':/过期/.test(result.error)?'CARD_EXPIRED':/不一致/.test(result.error)?'ACCOUNT_MISMATCH':!currentConfig.cardKey.trim()?'CARD_REQUIRED':'CARD_NOT_ACTIVATED');
                result.code=code;this.cardFailure(code,result.error);
            }
            return result;
        },
        checkReady: function(paid = false) {
            if (AccountGuard.check() || !this.getCurrentAccountId()) return { ok: false, error: '账号变化或尚未加载，请等待页面重新加载' };
            const cardKey = currentConfig.cardKey.trim();
            if (!cardKey) return { ok: false, error: '未激活卡密：请在面板填入并激活授权卡密' };
            let st = this.getCachedStatus();
            if (!st || !st.card_key || st.card_key !== cardKey) {
                return { ok: false, error: '请先激活卡密，或点击“查看余额”同步已有卡密' };
            }
            if (st.status !== 'bound') return { ok:false,code:st.status==='disabled'?'CARD_DISABLED':'CARD_NOT_ACTIVATED',error:st.status==='disabled'?'卡密已被禁用，请更换有效卡密':'请先激活卡密' };
            // 【2.8.3】先查账号一致性：缓存里那张卡是别的账号绑定的，就地拦住，
            // 不发请求（否则服务端只会回一句「该卡密已绑定其他账号」，用户看不懂）。
            const mm = this.accountMismatch();
            if (mm) {
                return { ok: false, code: 'ACCOUNT_MISMATCH', error: `卡密已绑定其他账号（${mm.cached}）：请登录该账号，或换用当前账号的卡密` };
            }
            // 有效期检查：bind 与 quota 通用。quota 自 2026-10-13 起也有时限（服务端首次激活时定格，
            // 默认 90 天≈3 个月）；未激活过的卡 expires_at 为 null，即不限期，照常放行。
            if (st.expires_at && new Date(String(st.expires_at).replace(' ', 'T')) < new Date()) {
                return { ok: false, error: '卡密已过期，请续费' };
            }
            if (!paid && st.type === 'bind') {
                // 统一额度模型：bind 也有余额，扣完即停
                if (st.balance_cent == null || st.balance_cent <= 0) {
                    return { ok: false, code: 'INSUFFICIENT_BALANCE', error: '额度不足：余额已用完，请购买新卡密' };
                }
            } else if (!paid && st.balance_cent <= 0) {
                return { ok: false, code: 'INSUFFICIENT_BALANCE', error: '本地余额不足；如已充值，请点击“查看余额”同步额度' };
            }
            return { ok: true, status: st };
        },
        // 答题代理：messages 已构建好，发到服务端调用 AI 并扣费
        // 【2.5.9】timeout 参数化：考试批量路径传「等待超时」滑块值，其余路径沿用原 70 秒
        answer: async function(messages, timeout = AUTH_ANSWER_TIMEOUT_MS) {
            return this.request('/api/answer', {
                card_key: currentConfig.cardKey.trim(),
                account_id: this.getCurrentAccountId(),
                messages: messages,
                model: currentConfig.deepseekModel
            }, timeout);
        },
        // 【3.0】批量题库答题：一次把本课全部题发过去，服务端负责查库/入库/未命中调 AI。
        // 返回 { answers:[{seq,answer,source}], balance_cent, cost_cent, lib_hits, asked_ai }
        answerBatch: async function(graphId, questions, timeout = AUTH_BATCH_TIMEOUT_MS, exam = false) {
            return this.request(exam ? '/api/answer/exam' : '/api/answer', {
                card_key: currentConfig.cardKey.trim(),
                account_id: this.getCurrentAccountId(),
                model: currentConfig.deepseekModel,
                graph_id: String(graphId || ''),
                questions: questions
            }, timeout);
        },
        // 【3.0】上报平台参考答案（错题采集产出）→ 服务端题库 corrected。
        // 服务端不调 AI、不扣费，只校验卡密有效性；失败静默，不影响本地采集结果。
        reportQuestionBank: async function(graphId, items, timeout = AUTH_BATCH_TIMEOUT_MS) {
            return this.request('/api/qbank/report', {
                card_key: currentConfig.cardKey.trim(),
                account_id: this.getCurrentAccountId(),
                graph_id: String(graphId || ''),
                items: items
            }, timeout);
        },
        // 联系开发者：弹出留言框，提交到 /api/feedback（服务端推 Termux 通知到 Pad）
        openFeedbackModal: function() {
            const overlay = document.createElement('div');
            overlay.id = 'feedback-overlay';
            const box = document.createElement('div');
            box.className = 'feedback-modal' + (currentConfig.glassBlur ? ' panel-glass' : '');
            box.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                    <span class="fb-title">💬 联系开发者</span>
                    <button id="fb-close" style="background:none;color:#999;font-size:18px;padding:0 6px;border-radius:50%;" aria-label="关闭">✕</button>
                </div>
                <div class="fb-desc">遇到问题（如「上游算力用尽」）可以直接留言，开发者会尽快处理。服务端一般几分钟内就能收到通知。</div>
                <div class="fb-limit">每个卡密每天最多留言 5 条，超出请明天再试</div>
                <textarea id="fb-content" placeholder="请描述你遇到的问题（如哪个功能失效、卡密状态、报错内容等）" style="height:110px;resize:vertical;"></textarea>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;gap:8px;">
                    <input id="fb-contact" placeholder="联系方式（QQ/微信，可空）" style="flex:1;">
                    <button id="fb-send" style="white-space:nowrap;">发送</button>
                </div>
                <div id="fb-msg" style="font-size:12px;margin-top:8px;min-height:16px;"></div>
            `;
            overlay.appendChild(box);
            document.body.appendChild(overlay);
            // esc 关闭 / 点遮罩关闭
            const close = () => overlay.remove();
            const onKey = (e) => { if (e.key === 'Escape') close(); };
            document.addEventListener('keydown', onKey);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
            box.querySelector('#fb-close').addEventListener('click', close);
            // 发送：需已激活卡密（服务端也会强制校验+每日限流）；成功不关弹窗
            box.querySelector('#fb-send').addEventListener('click', async () => {
                const content = box.querySelector('#fb-content').value.trim();
                const msgEl = box.querySelector('#fb-msg');
                if (!currentConfig.cardKey.trim()) {
                    msgEl.textContent = '请先填入并激活授权卡密，再联系开发者（防滥用）';
                    msgEl.style.color = '#ff4d4f';
                    return;
                }
                if (!content) { msgEl.textContent = '请先填写留言内容'; msgEl.style.color = '#ff4d4f'; return; }
                msgEl.textContent = '发送中...'; msgEl.style.color = '#999';
                const res = await AuthService.request('/api/feedback', {
                    name: '', contact: box.querySelector('#fb-contact').value.trim(),
                    content: content, card_key: currentConfig.cardKey.trim()
                });
                if (res && res.success) {
                    msgEl.textContent = '✅ 留言已提交，开发者会尽快处理'; msgEl.style.color = '#52c41a';
                    box.querySelector('#fb-content').value = '';
                    box.querySelector('#fb-contact').value = '';
                } else {
                    msgEl.textContent = '❌ 提交失败：' + ((res && res.msg) || '请检查服务器连接'); msgEl.style.color = '#ff4d4f';
                }
            });
        }
    };

    // ============================ DeepSeek API模块 ============================
    const DeepSeekService = {
        // 提示词注入审核：检测常见越狱/指令注入模式，返回命中的风险名称列表
        checkInjection: function(text) {
            if (!text) return [];
            const patterns = [
                { re: /忽略\s*(?:上面|以上|之前|前面|前述|此前)?\s*(?:的)?\s*(?:指令|提示|要求|内容|规则|设定|所有)/, name: '忽略指令注入' },
                { re: /ignore\s+(?:previous|all|above|prior|everything|instructions)/i, name: '忽略指令注入(英文)' },
                { re: /忘记\s*(?:之前|上面|以上|所有)\s*(?:的)?\s*(?:指令|设定|规则|提示)/, name: '忘记指令注入' },
                { re: /你\s*(?:现在|开始|被)?\s*(?:要|是)?\s*(?:帮我)?\s*(?:扮演|当成|装作|假装)/, name: '角色伪装注入' },
                { re: /jailbreak|developer mode|dev mode|DAN/i, name: '越狱关键词' },
                { re: /system\s*prompt/i, name: '系统提示词探询' },
                { re: /重新\s*(?:编写|生成|设置|设计)\s*(?:你)?\s*(?:的)?\s*(?:指令|提示词|规则)/i, name: '重写指令注入' },
                { re: /─{10,}|━━{3,}/, name: '伪装分隔符' },
            ];
            return patterns.filter(p => p.re.test(text)).map(p => p.name);
        },
        getAnswerFromDeepSeek: async function(question, options, questionType, hintData) {
            const systemPrompt = this.buildSystemPrompt(questionType);
            const userPrompt = this.buildUserPrompt(question, options, questionType);

            // 提示词审核：检测注入风险，命中则阻止发送并提示
            const injection = this.checkInjection(systemPrompt + '\n' + userPrompt);
            if (injection.length > 0) {
                Logger.milestone(`⚠️ 检测到提示词注入风险(${injection.join('、')})，已阻止本次AI调用`);
                utils.showMessage(`⚠️ 检测到提示词注入风险（${injection.join('、')}），已阻止AI调用`, 'warning');
                return [];
            }

            // 授权校验（卡密）
            const ready = await AuthService.ensureReady();
            if (!ready.ok) {
                utils.showMessage(ready.error, 'warning');
                Logger.add('error', '授权校验未通过', ready.error);
                return [];
            }

            Logger.ai('调用AI(代理)', 'System: ' + systemPrompt + '\nUser: ' + userPrompt);
            const res = await AuthService.answer([
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt }
            ]);
            if (!res.success) {
                // 服务端是余额最终来源；拒绝后更新本地显示，不额外触发状态请求。
                if (res.code === 'INSUFFICIENT_BALANCE') {
                    const cached = AuthService.getCachedStatus();
                    if (cached) { cached.balance_cent = 0; AuthService.setCachedStatus(cached); }
                    if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
                    utils.showMessage(res.msg, 'error');
                } else if (AuthService.isUpstreamFailure(res.code) && AuthService.hasBalance()) {
                    // 上游失效/未配置/禁用（服务端问题，非用户余额问题）
                    utils.showMessage('上游算力用尽，请联系开发者', 'error');
                } else {
                    utils.showMessage('AI请求失败：' + res.msg, 'error');
                }
                Logger.add('error', 'AI代理请求失败', res.code + ' - ' + res.msg);
                return [];
            }
            try {
                const raw = (res.data && res.data.content || '').trim();
                const answer = this.parseAIResponse(raw, questionType, options);
                Logger.ai('AI响应(代理)', '原始: ' + raw + '\n解析: ' + JSON.stringify(answer));
                // 同步本地缓存的余额，并实时刷新主页面「授权」余额显示
                if (res.data && res.data.balance_cent !== undefined) {
                    const cached = AuthService.getCachedStatus();
                    if (cached) { cached.balance_cent = res.data.balance_cent; AuthService.setCachedStatus(cached); }
                }
                if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
                return answer;
            } catch (e) {
                Logger.add('error', 'AI解析失败', e.message);
                return [];
            }
        },
        refreshAuthStatus: async function() {
            if (!currentConfig.cardKey.trim()) { utils.showMessage('请先填入卡密', 'warning'); return false; }
            utils.showMessage('正在刷新授权状态...', 'info');
            const status = await AuthService.refreshStatus();
            if (status) {
                if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
                const power = status.power != null ? status.power : (status.balance_cent || 0);
                const est = status.est_questions != null ? status.est_questions : '';
                utils.showMessage(`授权状态已刷新（${status.type === 'bind' ? '绑定账号型' : '额度型'}，算力 ${power} 分${est !== '' ? ' · 约 ' + est + ' 道' : ''}）`, 'success');
                return true;
            } else {
                utils.showMessage('刷新授权状态失败，请检查网络或卡密', 'error');
                return false;
            }
        },
        testPrompt: async function(question, options, questionType) {
            // 用当前生效的提示词实际调用AI一次，返回完整 prompt 与原始回复
            if (!currentConfig.cardKey.trim()) { utils.showMessage('请先填入并激活卡密', 'warning'); return null; }
            const systemPrompt = this.buildSystemPrompt(questionType);
            const userPrompt = this.buildUserPrompt(question, options, questionType);
            // 提示词审核：命中注入则拦截，不发请求
            const injection = this.checkInjection(systemPrompt + '\n' + userPrompt);
            if (injection.length > 0) {
                Logger.milestone(`⚠️ 提示词测试：检测到注入风险(${injection.join('、')})，未发送`);
                return { systemPrompt, userPrompt, raw: `⚠️ 已拦截：检测到提示词注入风险（${injection.join('、')}）`, status: 'blocked' };
            }
            const res = await AuthService.answer([
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userPrompt }
            ]);
            if (!res.success) {
                // 有余额但上游全部失效：raw 直接显示修正文案（开发面板 AI 回复框可读）
                const msg = (AuthService.isUpstreamFailure(res.code) && AuthService.hasBalance())
                    ? '上游算力用尽，请联系开发者'
                    : res.msg;
                return { systemPrompt, userPrompt, raw: msg, status: res.code };
            }
            const raw = (res.data && res.data.content || '').trim();
            Logger.ai('提示词测试', 'System: ' + systemPrompt + '\nUser: ' + userPrompt + '\nAI回复: ' + raw);
            // 同步余额缓存 + 刷新主页面授权余额显示（测试也会扣费）
            if (res.data && res.data.balance_cent !== undefined) {
                const cached = AuthService.getCachedStatus();
                if (cached) { cached.balance_cent = res.data.balance_cent; AuthService.setCachedStatus(cached); }
            }
            if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
            return { systemPrompt, userPrompt, raw, status: 'ok' };
        },
        buildSystemPrompt: function(questionType) {
            const defaults = {
                'judgment': '你是实验室安全课程专家，判断以下陈述是否正确，仅回答"正确"或"错误"，不要解释。',
                'single': '你是实验室安全课程专家，回答以下单选题，仅返回选项字母（如A、B），不要解释。',
                'multiple': '你是实验室安全课程专家，回答以下多选题，返回所有正确选项字母（如A,B,C），不要解释。',
                'default': '你是实验室安全课程专家，准确回答以下问题，直接给出答案。'
            };
            // 复习模式：禁止自定义提示词，强制用题型默认（避免与错题数据注入冲突）
            if (currentConfig.reviewMode) {
                return defaults[questionType] || defaults['default'];
            }
            // 统一自定义提示词：填了所有题型都用它，否则按题型用默认
            const custom = currentConfig.customPrompt;
            return (custom && custom.trim()) ? custom.trim() : (defaults[questionType] || defaults['default']);
        },
        buildUserPrompt: function(question, options, questionType, hintData) {
            let prompt = '';
            // 用户自定义 User 提示词（可选）：复习模式下禁用（避免与错题注入冲突）
            if (!currentConfig.reviewMode && currentConfig.customUserPrompt && currentConfig.customUserPrompt.trim()) {
                prompt += currentConfig.customUserPrompt.trim() + '\n\n';
            }
            prompt += `题目：${question}\n`;
            if (options && options.length > 0) {
                prompt += '选项：\n';
                options.forEach((opt, idx) => prompt += `${String.fromCharCode(65 + idx)}. ${opt}\n`);
            }
            return prompt + '\n请直接给出答案：';
        },

        parseAIResponse: function(aiResponse, questionType, options) {
            if (!aiResponse) return [];
            aiResponse = aiResponse.trim();
            if (questionType === 'judgment') {
                if (aiResponse.includes('正确') || aiResponse.includes('对') || aiResponse === 'A') return ['正确'];
                if (aiResponse.includes('错误') || aiResponse.includes('错') || aiResponse === 'B') return ['错误'];
            }
            if (questionType === 'single') {
                const match = aiResponse.match(/[A-D]/);
                if (match && options && options.length > 0) {
                    const index = match[0].charCodeAt(0) - 65;
                    if (index >= 0 && index < options.length) return [options[index]];
                }
                return [aiResponse];
            }
            if (questionType === 'multiple') {
                let answers = [];
                const matches = aiResponse.match(/[A-D]/g);
                if (matches) {
                    matches.forEach(letter => {
                        const index = letter.charCodeAt(0) - 65;
                        if (index >= 0 && index < options.length && !answers.includes(options[index])) answers.push(options[index]);
                    });
                }
                return answers.length > 0 ? answers : [aiResponse];
            }
            return [aiResponse];
        }
    };

    // ============================ 商品介绍数据（与酷发卡上架档位对应） ============================
    // 注意：这里**不再存 buyUrl** —— 购买链接由 ShopConfig.linkFor(key) 热加载提供（见文件头
    // SHOP_FALLBACK / /api/shop-config），换发卡站不必改源码。
    const GOODS_INTRO = [
        {
            key: 'trial', shortName: '尝鲜款', name: '尝鲜款 · 绑定型',
            badge: '绑定账号型', type: '绑定账号型（一人一码）',
            price: '¥0.50', power: '80 算力', questions: '约 42 道',
            validity: '10 天（激活起算）', unitCost: '≈0.012 元/道',
            fit: '最低门槛体验：先花小钱试水完整 AI 功能',
            desc: '激活时绑定当前登录账号，卡密专属该账号使用，不可更换。适合想低成本体验 AI 自动答题 / 自动播放效果，确认可用后再买账号型。'
        },
        {
            key: 'account', shortName: '账号型', name: '账号型 · 绑定型',
            badge: '绑定账号型', type: '绑定账号型（一人一码）',
            price: '¥5.00', power: '1420 算力', questions: '约 747 道',
            validity: '10 天（激活起算）', unitCost: '≈0.007 元/道',
            fit: '单账号 10 天内把课程与考试一次刷完',
            desc: '绑定当前登录账号，一人一码。1420 算力约可答 747 道，覆盖单个账号完整的课程 + 考试量，10 天有效期；单价成本最低，买一份基本够一个号刷完。'
        }
    ];

    // ============================ UI面板构建与交互 ============================
    const ControlPanel = {
        powerView: 'ball',  // 算力显示模式：'ball' 余额 / 'total' 总量，点击切换
        createPanel: function() {
            if (document.getElementById('ai-helper-panel')) return;

            const panel = document.createElement('div');
            panel.id = 'ai-helper-panel';
            // 商品介绍：子 tab 数量由 GOODS_INTRO 决定（当前 2 档：尝鲜 / 账号型），数据驱动渲染
            const slots=[...GOODS_INTRO,...['quota1','quota2'].map(key=>({...GOODS_INTRO[0],key}))];
            const introSubTabsHtml = slots.map(g =>
                `<button class="intro-sub-tab${g.key === GOODS_INTRO[0].key ? ' active' : ''}" data-goods="${g.key}">${g.shortName}</button>`
            ).join('');
            const introSubContentsHtml = slots.map(g => `
                <div class="intro-sub-content" data-goods="${g.key}">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px;">
                        <span class="intro-goods-name">${g.name}</span>
                        <a class="intro-price-btn" data-goods="${g.key}" href="${ShopConfig.linkFor(g.key)}" target="_blank" rel="noopener">${ShopConfig.buttonText(g.key, g.price)}</a>
                    </div>
                    <span class="intro-badge">${g.badge}</span>
                    <table class="intro-spec">
                        <tr><td>卡密类型</td><td>${g.type}</td></tr>
                        <tr><td>算力额度</td><td>${g.power}</td></tr>
                        <tr><td>约可答题</td><td>${g.questions}</td></tr>
                        <tr><td>有效期</td><td>${g.validity}</td></tr>
                        <tr><td>单题成本</td><td>${g.unitCost}</td></tr>
                    </table>
                    <div class="intro-fit">🎯 ${g.fit}</div>
                    <div class="intro-desc">${g.desc}</div>
                </div>
            `).join('');
            panel.innerHTML = `
                <div id="panel-highlight"></div>
                <div class="head">
                    <span style="font-size:14px;display:inline-flex;align-items:center;gap:6px;">实安课程 · v${SCRIPT_INFO.version}</span>
                    <div style="display:flex;align-items:center;gap:5px;">
                        <button id="tutorial-toggle-btn" aria-label="使用教程" aria-controls="course-tutorial" aria-expanded="false" style="background:#1890ff;color:white;padding:4px 8px;">教程</button>
                        <button id="dev-toggle-btn" aria-label="开发者设置" aria-controls="dev-panel" aria-expanded="false" style="background: #1890ff; color: #fff; box-shadow: none; padding: 4px 8px;">⚙</button>
                        <button id="panel-toggle" style="background: #1890ff; color: #fff; box-shadow: none; padding: 4px 10px;">收起</button>
                    </div>
                </div>

                <!-- tab 导航 -->
                <div class="panel-tabs">
                    <span class="panel-tab-indicator"></span>
                    <button class="panel-tab active" data-tab="auth">授权</button>
                    <button class="panel-tab" data-tab="answer" data-tooltip="脚本在切换课程之后会自动捕捉视频题目并完成，原本弹窗只会闪一下，实际已经答题完成。">答题</button>
                    <button class="panel-tab" data-tab="video">视频</button>
                    <button class="panel-tab" data-tab="exam" data-tooltip="考试模式会把多道题打包成一批交给 AI，每题摊到的提示词与输出外壳更少，单题算力消耗与练习模式基本持平（按默认单轮 10 题计，约 1.9 分/道）。">考试</button>
                    <button class="panel-tab" data-tab="intro">介绍</button>
                </div>

                <!-- 授权 -->
                <div id="tab-auth" class="panel-tab-content">
                    <div class="item">
                        <label>授权卡密</label>
                        <input type="text" id="card-key" value="${currentConfig.cardKey}" placeholder="输入授权卡密">
                    </div>
                    <div class="item auth-actions" style="margin-top: -5px; gap: 6px;">
                        <button id="activate-btn">激活卡密</button>
                        <button id="test-api-btn" data-tooltip="查看余额：查询当前卡密的授权和余额，不调用 AI、不扣费">查看余额</button>
                        <button id="buy-btn" data-tooltip="购买前建议先看看「介绍」页，了解各档位区别和计费方式">购买卡密</button>
                        <button id="contact-btn" data-tooltip="遇到问题（如上游算力用尽）可以在这里留言联系开发者">留言反馈</button>
                    </div>
                    <div id="auth-status-text" style="margin: 2px 0 4px; font-size: 12px; color: #333; line-height: 1.8;">未激活</div>
                </div>

                <!-- 答题 -->
                <div id="tab-answer" class="panel-tab-content">
                    <div class="btn-group">
                        <button id="collect-mistakes-btn" style="background: #1890ff; font-size: 12px;" data-tooltip="自动采集平台错题答案，返回学习页后只重答匹配的错题；沿用原有计费规则。">采集并重答错题</button>
                        <button id="skip-answered-btn" data-tooltip="已答跳过（默认开）：提交成功的题号会记在本机，下次进同一节不再重复 POST，省时间也少撞平台限流。&#10;关掉它 = 老行为（每次进节全量重发）。&#10;Shift + 点击 = 清空这本「已答账本」。" style="background: #173f82; color: #fff; font-size: 12px;">跳过已答: 开</button>
                    </div>
                    <div class="btn-group">
                        <button id="one-key-btn">一键完成课程中所有题目</button>
                    </div>
                    <div class="item">
                        <label data-tooltip="提交闸门（默认开）：关 = 全课只抓题、取答案，不往平台提交（提交条会停着）。&#10;开着的时候随时可以关/开，相当于暂停/继续交卷；刷新后没交的会自动续交。">答题后自动提交</label>
                        <label class="switch-wrap">
                            <input type="checkbox" id="auto-submit-switch" ${currentConfig.autoSubmit ? 'checked' : ''}>
                            <span class="switch-track"><i class="switch-knob"></i></span>
                        </label>
                    </div>
                    <div class="item">
                        <label data-tooltip="平台「视频习题」弹窗会被秒关，由自绘窗口接管显示题目与提交结果。">显示答题窗口</label>
                        <label class="switch-wrap">
                            <input type="checkbox" id="answer-window-switch" ${currentConfig.answerWindowOn ? 'checked' : ''}>
                            <span class="switch-track"><i class="switch-knob"></i></span>
                        </label>
                    </div>

                    <details id="review-debug-data" style="margin-top:8px;font-size:12px;">
                        <summary style="cursor:pointer;">本地错题数据（调试，只读） <button type="button" id="clear-review-data-btn" style="padding:3px 9px;font-size:11px;" title="只清空本地错题，不影响服务端题库或已答记录">清空数据</button></summary>
                        <pre style="max-height:240px;overflow:auto;white-space:pre-wrap;word-break:break-word;"></pre>
                    </details>
                </div>

                <!-- 视频 -->
                <div id="tab-video" class="panel-tab-content">
                    <div class="item">
                        <label>自动展开章节</label>
                        <label class="switch-wrap">
                            <input type="checkbox" id="expand-chapters-switch" ${currentConfig.expandChapters ? 'checked' : ''}>
                            <span class="switch-track"><i class="switch-knob"></i></span>
                        </label>
                    </div>
                    <div class="item">
                        <label data-tooltip="原「不许暂停」已合并到此开关：开启时暂停会自动恢复播放">视频自动播放</label>
                        <label class="switch-wrap">
                            <input type="checkbox" id="auto-play-switch" ${currentConfig.autoPlayVideo ? 'checked' : ''}>
                            <span class="switch-track"><i class="switch-knob"></i></span>
                        </label>
                    </div>
                    <div class="item">
                        <label>播完自动切换</label>
                        <label class="switch-wrap">
                            <input type="checkbox" id="auto-switch-video-switch" ${currentConfig.autoSwitchVideo ? 'checked' : ''}>
                            <span class="switch-track"><i class="switch-knob"></i></span>
                        </label>
                    </div>
                    <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                        <div style="display:flex; justify-content:space-between; align-items:center;">
                            <label>视频播放倍速</label>
                            <span id="video-speed-label" style="font-size:13px; color:#1890ff; font-weight:bold;">${currentConfig.videoSpeed}x</span>
                        </div>
                        <input type="range" id="video-speed" min="1" max="6" step="0.1" value="${currentConfig.videoSpeed}" data-tooltip="高倍速会漏进度，推荐使用建议区间内的倍速数值" style="width:100%; accent-color:#1890ff;">
                        <div style="display:flex; justify-content:space-between; font-size:11px; color:#999;">
                            <span>1x</span><span>6x</span>
                        </div>
                    </div>
                    <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                        <label>推进状态（只读）</label>
                        <div id="pusher-status" style="font-size:12px; color:#1890ff; padding:4px 0; line-height:1.4;">未开始</div>
                    </div>
                </div>

                <!-- 考试 -->
                <div id="tab-exam" class="panel-tab-content">
                    <div class="item exam-action-row">
                        <button type="button" id="exam-start-btn" class="exam-act-btn exam-act-start" data-on="0" data-tooltip-tone="blue" data-tooltip="开启后，进入考试页面即自动抓题答题；再点一次停止">▶ 开始考试</button>
                    </div>
                    <div class="item">
                        <label id="exam-submit-label">手动提交</label>
                        <div class="exam-submit-slot is-manual" id="exam-submit-slot">
                            <button type="button" id="exam-fill-btn" class="exam-manual-submit-btn exam-fill-btn" data-state="idle" data-empty="1" data-tooltip="暂无已获取的答案，请先让批量答题跑一轮">填入答案</button>
                            <button type="button" id="exam-manual-submit-btn" class="exam-manual-submit-btn" data-state="idle" data-empty="1" data-tooltip="页面上还没有答案：请先点「填入答案」，或让批量答题跑一轮">提交本次考试</button>

                        </div>
                    </div>
                    <div id="exam-visual-progress" style="margin-top:8px;padding:9px 10px;border-radius:9px;background:rgba(24,144,255,0.08);font-size:11px;line-height:1.65;">
                        <label for="exam-grab-progress">抓题：<span id="exam-grab-count">尚未开始</span></label>
                        <div id="exam-grab-progress" role="progressbar" aria-label="抓题进度" style="position:relative;width:100%;height:16px;border-radius:7px;overflow:hidden;background:#dce3ec;"><i id="exam-grab-part" style="position:absolute;left:0;top:0;bottom:0;background:#52c98a;width:0;transition:width .22s;"></i></div>
                        <div style="display:flex;gap:12px;font-size:10px;color:#666;margin:3px 0 8px;"><span style="color:#268952;">● 已抓取</span><span>● 待抓取</span></div>
                        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;"><label for="exam-answer-progress">答题：<span id="exam-answer-count">等待考试开始</span></label><span id="exam-answer-state" role="status" aria-live="polite" style="margin-left:auto;color:#1890ff;white-space:nowrap;">未开始</span></div>
                        <div id="exam-answer-progress" role="progressbar" aria-label="考试答题进度：蓝色题库、紫色AI、红色失败" style="position:relative;width:100%;height:16px;border-radius:7px;overflow:hidden;background:#dce3ec;">
                            <i id="exam-library-part" style="position:absolute;left:0;top:0;bottom:0;background:#5fa8ff;width:0;transition:width .22s;"></i>
                            <i id="exam-ai-part" style="position:absolute;top:0;bottom:0;background:#b592fa;width:0;transition:width .22s;"></i>
                            <i id="exam-failed-part" style="position:absolute;right:0;top:0;bottom:0;background:#e5484d;width:0;transition:width .22s;"></i>
                        </div>
                        <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:10px;color:#666;margin-top:3px;"><span style="color:#3589dc;">● 题库</span><span style="color:#8756c9;">● AI</span><span style="color:#d63e43;">● 失败</span><span>● 待答</span></div>
                    </div>
                    <div class="item" style="margin-top:6px;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
                        <button type="button" id="exam-retry-missing-btn" data-tooltip="只重试尚未获取答案的题目；已有答案保持不变，完成后仍须手动提交">重试未答出题目</button>
                        <button type="button" id="exam-clear-store-btn" data-tooltip="清除本机保存的考试答案、进度和统计">清除考试数据</button>
                    </div>

                </div>

                <!-- 介绍：卡密类型 + 价格档位（子 tab 由 GOODS_INTRO 生成，当前 2 档） -->
                <div id="tab-intro" class="panel-tab-content">
                    <div class="intro-sub-tabs"><span class="intro-indicator"></span>${introSubTabsHtml}</div>
                    <div class="intro-sub-view"><div class="intro-sub-track">${introSubContentsHtml}</div></div>
                </div>

                <!-- 全局页脚：计费说明 + 价格说明（均可折叠，内容另起一行，跨 tab 可见） -->
                <div style="padding-top: 8px; margin-top: 6px; border-top: 1px dashed rgba(0,0,0,0.1);">
                    <button class="price-note-toggle" data-note="fee">💡 计费说明（点击展开）</button>
                    <div class="price-note-body" data-note="fee">算力按 AI 的 token 消耗计费（模型的思考过程不计费），提示词越长或错题参考数据越多，单次消耗会相应增加。面板显示的是本地缓存快照，不是实时值；要同步最新余额请点「查看余额」（只查询、不扣费）</div>
                    <button class="price-note-toggle" data-note="price">💰 价格说明（点击展开）</button>
                    <div class="price-note-body" data-note="price">
                        <b>价格已下调（2026-11-14 起）：</b>尝鲜款降至 ¥0.50（80 算力，约 42 道），账号型维持 ¥5.00（1420 算力，约 747 道，原价 ¥10.00 五折）。
                        题库在持续自增长——同一道题被答过一次后，后续再遇到可直接从题库取答案，不必再调一次大模型，
                        AI 调用成本随之下降，这部分省下来的钱直接让给用户。<br>
                        价格主要覆盖以下几块成本：<br>
                        · <b>AI 模型调用费</b>：每一次答题都真实调用大模型 API，按 token 消耗计费，这是最大头（题库命中越多，这部分越低）；<br>
                        · <b>中转 + 服务器 + 域名费</b>：免去自己配置 API Key 的麻烦，卡密校验、答案代理、额度结算都跑在独立服务器上，填卡密即可直接调用 AI，含带宽与域名续费；<br>
                        · <b>脚本开发投入</b>：脚本诞生过程中开发调试、功能联调产生了大量真实 AI 调用，这部分成本也分摊在了价格里。<br>
                        按实际消耗扣算力：用多少、扣多少。
                    </div>
                </div>
            `;
            document.body.appendChild(panel);
            const examAdvanced = document.createElement('div');
            examAdvanced.id = 'exam-advanced-controls';
            examAdvanced.hidden = true;
            examAdvanced.innerHTML = `                    <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                            <span style="display:flex; align-items:center; gap:6px; min-width:0;">
                                <label>单轮题数</label>
                                <button type="button" class="price-note-toggle inline-note" data-note="hint-batch-size" data-label="ⓘ 说明" data-label-open="ⓘ 收起">ⓘ 说明</button>
                            </span>
                            <span style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
                                <input type="number" id="exam-batch-size" class="exam-num-input" min="${EXAM_BATCH_SIZE_MIN}" max="${EXAM_BATCH_SIZE_MAX}" step="1" inputmode="numeric" value="${currentConfig.examBatchSize}">
                                <span class="exam-param-unit">题</span>
                            </span>
                        </div>
                        <div class="price-note-body" data-note="hint-batch-size">每次交给 AI 的题目数量，可填 ${EXAM_BATCH_SIZE_MIN}–${EXAM_BATCH_SIZE_MAX}。调大省请求、但单次响应更长，截断风险上升。</div>
                    </div>
                    <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                            <span style="display:flex; align-items:center; gap:6px; min-width:0;">
                                <label>单次提交轮数</label>
                                <button type="button" class="price-note-toggle inline-note" data-note="hint-concurrency" data-label="ⓘ 说明" data-label-open="ⓘ 收起">ⓘ 说明</button>
                            </span>
                            <span style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
                                <input type="number" id="exam-concurrency" class="exam-num-input" min="${EXAM_CONCURRENCY_MIN}" max="${EXAM_CONCURRENCY_MAX}" step="1" inputmode="numeric" value="${currentConfig.examConcurrency}">
                                <span class="exam-param-unit">轮</span>
                            </span>
                        </div>
                        <div class="price-note-body" data-note="hint-concurrency">同一时间并发发起的批次数，可填 ${EXAM_CONCURRENCY_MIN}–${EXAM_CONCURRENCY_MAX}。调大更快、但并发过高易触发限流或超时。</div>
                    </div>
                    <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                            <span style="display:flex; align-items:center; gap:6px; min-width:0;">
                                <label>等待超时</label>
                                <button type="button" class="price-note-toggle inline-note" data-note="hint-timeout" data-label="ⓘ 说明" data-label-open="ⓘ 收起">ⓘ 说明</button>
                            </span>
                            <span style="display:flex; align-items:center; gap:4px; white-space:nowrap;">
                                <input type="number" id="exam-timeout" class="exam-num-input" min="${EXAM_TIMEOUT_MIN}" max="${EXAM_TIMEOUT_MAX}" step="${EXAM_TIMEOUT_STEP}" inputmode="numeric" value="${currentConfig.examRequestTimeout}">
                                <span class="exam-param-unit">秒</span>
                            </span>
                        </div>
                        <div class="price-note-body" data-note="hint-timeout">单批请求最多等多久，可填 ${EXAM_TIMEOUT_MIN}–${EXAM_TIMEOUT_MAX} 秒（推荐默认 ${EXAM_TIMEOUT_DEFAULT} 秒）。超时即判定该批失败并停止重试（不原样重发），可调小「单轮题数」或调大此处后重跑。</div>
                    </div>
                    `;
            panel.appendChild(examAdvanced);
            // 高级UI（默认关=白色面板；开=毛玻璃+物理效果）
            if (currentConfig.glassBlur) panel.classList.add('panel-glass');
            // Tab 切换动画
            if (currentConfig.tabAnimEnabled) panel.classList.add('tab-anim');

            this.bindEvents(panel);

            // 售卖链接热加载：上面的 HTML 已按「本地缓存 / 内置兜底」渲染出可用链接，
            // 这里再拉一次远程配置，拿到后原地刷新按钮（失败静默保持兜底，不打扰用户）
            ShopConfig.load();
        },

        bindEvents: function(panel) {
            const highlight = panel.querySelector('#panel-highlight');
            const toggleBtn = panel.querySelector('#panel-toggle');
            // 水球模式核心光球（CSS .water-ball 时显示）
            let waterCore = panel.querySelector('.water-ball-core');
            if (!waterCore) {
                waterCore = document.createElement('div');
                waterCore.className = 'water-ball-core';
                waterCore.textContent = '💧';
                panel.appendChild(waterCore);
            }

            // 折叠逻辑：mini 态改为真实 50px 圆形，避免缩放后保留椭圆外框。
            const togglePanel = () => {
                const willMini = !panel.classList.contains('mini');
                if (willMini) {
                    // 方案B：3D 高光已作用在内容视图 tabView；收起前清楚残留倾斜，面板本体由 CSS .mini transform:none 兜底
                    tabView.style.transform = '';
                    panel.classList.add('mini');
                    toggleBtn.textContent = '✨';
                    highlight.style.opacity = '0';
                    // mini 态 mousemove 高光已禁用；若面板本体仍有残留 inline，rAF 兜底清空
                    requestAnimationFrame(() => { if (panel.classList.contains('mini')) panel.style.transform = ''; });
                } else {
                    // 展开：移除 mini class，恢复正常面板尺寸。
                    panel.classList.remove('mini');
                    toggleBtn.textContent = '收起';
                    // 收起时窄宽度会把内容撑高；展开后清掉旧高度并按正常宽度重测。
                    const refreshExpandedHeight = () => {
                        const tabView = panel.querySelector('.panel-tab-view');
                        const activeTab = panel.querySelector('.panel-tab.active');
                        if (tabView) tabView.style.height = '';
                        if (activeTab) switchTab(activeTab.dataset.tab);
                    };
                    // 宽高过渡约 350ms，等过渡结束后再测量，避免按 50px 窄宽度计算。
                    setTimeout(refreshExpandedHeight, 400);
                }
            };
            toggleBtn.addEventListener('click', e => { e.stopPropagation(); if (!dragMoved) togglePanel(); });
            panel.addEventListener('click', () => { if (panel.classList.contains('mini') && !dragMoved) togglePanel(); });

            // ===== 果冻按钮：面板内所有 button 欠阻尼按压回弹 =====
            panel.querySelectorAll('button').forEach(b => utils.jellyPress(b));

            // ===== 彩蛋：长按标题栏 880ms 进入水球模式；水球态长按面板退出 =====
            (function(){
                const head = panel.querySelector('.head');
                if (!head) return;
                let wbTimer = null;
                // 按下启动计时；弹起取消（仅当计时尚未触发）；触发后切换一次
                const wbArm = (e) => {
                    if (!currentConfig.funWaterBall) return;
                    if (panel.classList.contains('mini')) return;
                    const isWB = panel.classList.contains('water-ball');
                    if (!isWB) {
                        // 进入：必须按在标题栏上
                        if (e.target !== head && !head.contains(e.target)) return;
                    } else {
                        // 退出：不能按在交互元素上
                        if (utils.isInteractiveEl(e)) return;
                    }
                    if (wbTimer) { clearTimeout(wbTimer); wbTimer = null; }
                    wbTimer = setTimeout(() => {
                        wbTimer = null;
                        if (!currentConfig.funWaterBall) return;
                        panel.classList.toggle('water-ball');
                        utils.log('💧 水球模式：' + (panel.classList.contains('water-ball') ? '开（长按水球退出）' : '关'));
                    }, 880);
                };
                const wbDisarm = () => {
                    if (wbTimer) { clearTimeout(wbTimer); wbTimer = null; }
                };
                head.addEventListener('mousedown', wbArm);
                panel.addEventListener('mousedown', wbArm);
                // 弹起/移出都打断未完成的长按；若计时已触发（timer=null）则不影响
                document.addEventListener('mouseup', wbDisarm);
                panel.addEventListener('mouseleave', wbDisarm);
            })();

            // 内容包装（carousel 两层：固定视口 + 平移 track）
            const tabView = document.createElement('div');
            tabView.className = 'panel-tab-view';
            const tabTrack = document.createElement('div');
            tabTrack.className = 'panel-tab-track';
            panel.querySelectorAll('.panel-tab-content').forEach(c => { c.style.display = 'block'; tabTrack.appendChild(c); });
            tabView.appendChild(tabTrack);
            panel.querySelector('.panel-tabs').after(tabView);
            const depthLayer = document.createElement('div');
            depthLayer.className = 'panel-depth-layer';
            const navigation = panel.querySelector('.panel-tabs');
            navigation.before(depthLayer);
            depthLayer.append(navigation, tabView);

            // tab 栏切换（胶囊滑块跟随激活 tab）
            const tabBtns = panel.querySelectorAll('.panel-tab');
            const tabIndicator = panel.querySelector('.panel-tab-indicator');
            const updateTabIndicator = () => {
                const active = panel.querySelector('.panel-tab.active');
                if (!tabIndicator || !active) return;
                tabIndicator.style.left = active.offsetLeft + 'px';
                tabIndicator.style.width = active.offsetWidth + 'px';
            };
            const switchTab = (name) => {
                const curBtn = panel.querySelector('.panel-tab[data-tab="' + name + '"]');
                const curIdx = curBtn ? Array.from(tabBtns).indexOf(curBtn) : 0;
                tabBtns.forEach(t => t.classList.toggle('active', t.dataset.tab === name));
                if (tabTrack && tabView) {
                    tabTrack.style.transform = 'translateX(' + (-curIdx * 100) + '%)';
                    const content = panel.querySelector('#tab-' + name);
                    if (content) tabView.style.height = content.offsetHeight + 'px';
                }
                updateTabIndicator();
                // 【2.5.20】进考试页签就重算一次提交槽位：按钮可用性以「卷面有没有答案」为准，
                // 而卷面可能在面板开着期间变化（自己在页面上作答 / 清过数据），不能只在初始化时算一次
                if (name === 'exam') {
                    try { ExamBatchProcessor.syncSubmitUI(); } catch (error) { /* 面板初始化不该被它拖垮 */ }
                }
            };
            let justDragged = false;
            tabBtns.forEach(t => t.addEventListener('click', () => {
                if (justDragged) { justDragged = false; return; }
                switchTab(t.dataset.tab);
            }));
            switchTab('auth');
            // 按当前页内容定高，避免被相邻长页撑出空白；异步状态更新后同步高度。
            const contentResize = new ResizeObserver(() => {
                if (panel.classList.contains('mini')) return;
                const active = panel.querySelector('.panel-tab.active');
                if (active) switchTab(active.dataset.tab);
                updateIntroIndicator();
            });
            panel.querySelectorAll('.panel-tab-content').forEach(content => contentResize.observe(content));

            // 介绍子 tab：胶囊 indicator + 内容 carousel 平移 + 拖动吸附（对齐主 tab 交互）
            const introBtns = panel.querySelectorAll('.intro-sub-tab');
            const visibleIntroBtns=()=>Array.from(introBtns).filter(b=>b.style.display!=='none').sort((a,b)=>a.style.order-b.style.order);
            const introIndicator = panel.querySelector('.intro-indicator');
            const introTrack = panel.querySelector('.intro-sub-track');
            const introView = panel.querySelector('.intro-sub-view');
            const updateIntroIndicator = () => {
                const active = panel.querySelector('.intro-sub-tab.active');
                if (!introIndicator || !active) return;
                introIndicator.style.left = active.offsetLeft + 'px';
                introIndicator.style.width = active.offsetWidth + 'px';
            };
            const switchIntroTab = (key) => {
                const curBtn = panel.querySelector('.intro-sub-tab[data-goods="' + key + '"]');
                const curIdx = curBtn ? visibleIntroBtns().indexOf(curBtn) : 0;
                introBtns.forEach(b => b.classList.toggle('active', b.dataset.goods === key));
                if (introTrack && introView) {
                    introTrack.style.transform = 'translateX(' + (-curIdx * 100) + '%)';
                }
                updateIntroIndicator();
            };
            let justDraggedIntro = false;
            introBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    if (justDraggedIntro) { justDraggedIntro = false; return; }
                    switchIntroTab(btn.dataset.goods);
                });
            });
            // 子 tab 胶囊拖动（弹簧跟随器，与主 tab 同款手感）
            const introTabsEl = panel.querySelector('.intro-sub-tabs');
            const introFollow = utils.createSpringFollower(v => { introIndicator.style.left = v + 'px'; });
            let dragIntro = false, introDragMoved = false, introDragStartX = 0, introDragStartLeft = 0;
            introTabsEl.addEventListener('mousedown', (e) => {
                dragIntro = true; introDragMoved = false;
                introDragStartX = e.clientX;
                introDragStartLeft = parseFloat(introIndicator.style.left) || introIndicator.offsetLeft || 0;
                introFollow.reset(introDragStartLeft);
            });
            document.addEventListener('mousemove', (e) => {
                if (!dragIntro) return;
                const dx = e.clientX - introDragStartX;
                if (!introDragMoved && Math.abs(dx) > 5) {
                    introDragMoved = true;
                    introIndicator.style.transition = 'none';
                }
                if (introDragMoved) {
                    const target = introDragStartLeft + dx;
                    const minL = 0;
                    const maxL = introTabsEl.clientWidth - introIndicator.offsetWidth;
                    introFollow.seek(utils.rubberBand(target, minL, maxL));
                }
            });
            document.addEventListener('mouseup', () => {
                if (!dragIntro) return;
                dragIntro = false;
                if (!introDragMoved) return;
                introDragMoved = false;
                introFollow.stop();
                introIndicator.style.transition = '';
                const indCenter = introIndicator.offsetLeft + introIndicator.offsetWidth / 2;
                let nearest = 0, best = Infinity;
                visibleIntroBtns().forEach((b, i) => {
                    const cx = b.offsetLeft + b.offsetWidth / 2;
                    const d = Math.abs(cx - indCenter);
                    if (d < best) { best = d; nearest = i; }
                });
                justDraggedIntro = true;
                setTimeout(() => { justDraggedIntro = false; }, 200);
                switchIntroTab(visibleIntroBtns()[nearest].dataset.goods);
            });
            switchIntroTab(visibleIntroBtns()[0].dataset.goods);

            // ===== 滑块拖拽：按住可拖动，越界用弹簧跟随器逼近，松手落在最近 tab =====
            const tabsEl = panel.querySelector('.panel-tabs');
            const tabFollow = utils.createSpringFollower(v => { tabIndicator.style.left = v + 'px'; });
            let draggingTab = false, tabDragMoved = false, dragStartX = 0, dragStartLeft = 0;
            tabsEl.addEventListener('mousedown', (e) => {
                draggingTab = true; tabDragMoved = false;
                dragStartX = e.clientX;
                dragStartLeft = parseFloat(tabIndicator.style.left) || tabIndicator.offsetLeft || 0;
                tabFollow.reset(dragStartLeft);
            });
            document.addEventListener('mousemove', (e) => {
                if (!draggingTab) return;
                const dx = e.clientX - dragStartX;
                if (!tabDragMoved && Math.abs(dx) > 5) {
                    tabDragMoved = true;
                    tabIndicator.style.transition = 'none';
                }
                if (tabDragMoved) {
                    const target = dragStartLeft + dx;
                    const minL = 0;
                    const maxL = tabsEl.clientWidth - tabIndicator.offsetWidth;
                    tabFollow.seek(utils.rubberBand(target, minL, maxL));
                }
            });
            document.addEventListener('mouseup', () => {
                if (!draggingTab) return;
                draggingTab = false;
                if (!tabDragMoved) return;
                tabDragMoved = false;
                tabFollow.stop();
                tabIndicator.style.transition = '';
                const indCenter = tabIndicator.offsetLeft + tabIndicator.offsetWidth / 2;
                let nearest = 0, best = Infinity;
                tabBtns.forEach((t, i) => {
                    const cx = t.offsetLeft + t.offsetWidth / 2;
                    const d = Math.abs(cx - indCenter);
                    if (d < best) { best = d; nearest = i; }
                });
                justDragged = true;
                setTimeout(() => { justDragged = false; }, 200);
                switchTab(tabBtns[nearest].dataset.tab);
            });

            // 拖拽逻辑（性能优化：rAF 节流 + 拖拽中禁 transition，解决拖动卡顿）
            let dragging = false, offsetX = 0, offsetY = 0, dragRafId = null;
            let dragMoved = false, startClientX = 0, startClientY = 0;
            let lastPX = 0, lastPY = 0, lastPT = 0, vX = 0, vY = 0;
            // 整个面板可拖，排除输入框/按钮/复选框/下拉框/textarea/标签等交互元素
            const isInteractiveEl = (el) => !!el.closest('input, button, textarea, select, label, a, [data-tab]');
            const endDrag = () => {
                dragging = false;
                if (dragRafId) { cancelAnimationFrame(dragRafId); dragRafId = null; }
                panel.classList.remove('dragging');
                panel.style.transition = '';
                document.removeEventListener('mousemove', onDragMove);
                document.removeEventListener('mouseup', endDrag);
                // 松手抛掷：速度够快才玩物理，否则吸附当前位置
                const speed = Math.hypot(vX, vY);
                if (dragMoved && speed >= 60) {
                    if (speed >= 200) utils.emitParticles(lastPX, lastPY, Math.round((speed - 170) / 12));
                    utils.launchPanelPhysics(panel, () => vX, () => vY);
                }
                vX = vY = 0;
                setTimeout(() => { dragMoved = false; }, 0);
            };
            const onDragMove = (e) => {
                if (!dragging) return;
                e.preventDefault();
                const now = performance.now();
                if (!dragMoved && (Math.abs(e.clientX - startClientX) > 5 || Math.abs(e.clientY - startClientY) > 5)) {
                    dragMoved = true;
                    lastPX = e.clientX; lastPY = e.clientY; lastPT = now;
                }
                if (!dragMoved) return;
                // 末速度估计：最近两帧位置差分，指数平滑消除抖动
                if (now - lastPT > 16) {
                    const dt = Math.max(1, now - lastPT);
                    vX = vX * 0.7 + ((e.clientX - lastPX) / dt * 1000) * 0.3;
                    vY = vY * 0.7 + ((e.clientY - lastPY) / dt * 1000) * 0.3;
                    lastPX = e.clientX; lastPY = e.clientY; lastPT = now;
                }
                if (dragRafId) return;
                dragRafId = requestAnimationFrame(() => {
                    dragRafId = null;
                    panel.style.left = (e.clientX - offsetX) + 'px';
                    panel.style.top = (e.clientY - offsetY) + 'px';
                    panel.style.right = 'auto';
                });
            };
            panel.addEventListener('mousedown', e => {
                if (!panel.classList.contains('mini') && isInteractiveEl(e.target)) return;
                panel.dataset.__physicsRunning = '';  // 打断惯性循环，交给拖拽接管
                panel.classList.remove('squash');
                dragging = true;
                panel.classList.add('dragging');
                // 用布局偏移（offsetLeft/offsetTop 不受 transform 缩放/3D 旋转影响，
                // 与拖拽写入的 style.left/top 同坐标系）→ mini 态缩成球或高光 transform 残留时拖动不再跳变
                offsetX = e.clientX - panel.offsetLeft;
                offsetY = e.clientY - panel.offsetTop;
                startClientX = e.clientX;
                startClientY = e.clientY;
                dragMoved = false;
                vX = vY = 0;
                lastPX = e.clientX; lastPY = e.clientY; lastPT = performance.now();
                panel.style.transition = 'none';
                document.addEventListener('mousemove', onDragMove);
                document.addEventListener('mouseup', endDrag);
            });

            utils.bindPanelDepth(panel);

            // 算力显示切换：点击「余额/总量」在余额↔总量间切换
            const authStatusEl = panel.querySelector('#auth-status-text');
            if (authStatusEl) {
                authStatusEl.addEventListener('click', (e) => {
                    if (e.target.closest('[data-power-toggle]')) {
                        this.powerView = this.powerView === 'total' ? 'ball' : 'total';
                        this.updateAuthStatusUI();
                    }
                });
            }

            // 卡密输入框实时同步：输入框为唯一真源，清空时清除旧卡缓存，避免「空输入框但旧卡状态残留」
            const cardKeyInput = panel.querySelector('#card-key');
            if (cardKeyInput) {
                cardKeyInput.addEventListener('input', () => {
                    currentConfig.cardKey = cardKeyInput.value.trim();
                    GM_setValue('cardKey', currentConfig.cardKey);
                    if (!currentConfig.cardKey) {
                        AuthService.setCachedStatus({});
                        Logger.add('info', '卡密输入框已清空，清除本地状态缓存');
                    }
                    if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
                });
            }

            // 业务按键绑定：激活卡密 + 刷新状态
            panel.querySelector('#activate-btn').addEventListener('click', async () => {
                const input = panel.querySelector('#card-key');
                currentConfig.cardKey = input.value.trim();
                GM_setValue('cardKey', currentConfig.cardKey);
                await AuthService.activate();
                this.updateAuthStatusUI();
            });
            // 手动刷新授权状态；不调用 AI、不扣费。
            panel.querySelector('#test-api-btn').addEventListener('click', () => {
                // 始终以输入框当前值为准，避免残留内存旧卡
                const input = panel.querySelector('#card-key');
                if (input) { currentConfig.cardKey = input.value.trim(); GM_setValue('cardKey', currentConfig.cardKey); }
                DeepSeekService.refreshAuthStatus();
            });
            // 购买卡密：切换到面板内的商品介绍与购买页。
            panel.querySelector('#buy-btn').addEventListener('click', () => {
                switchTab('intro');
            });
            // 联系开发者：弹出留言框，提交到服务端 /api/feedback（Pad 收 Termux 通知）
            panel.querySelector('#contact-btn').addEventListener('click', () => {
                AuthService.openFeedbackModal();
            });
            // 按钮悬停提示（JS 独立 tooltip，挂 body 避免面板 overflow:hidden 裁剪左侧）
            panel.querySelectorAll('[data-tooltip]').forEach((el) => {
                el.addEventListener('mouseenter', function () {
                    const tip = document.createElement('div');
                    tip.className = 'ai-tooltip-dyn';
                    tip.textContent = this.dataset.tooltip || '';
                    // 【2026-10-09】悬停提示配色统一：一律使用原 data-tooltip-tone="blue" 的蓝色调
                    // （原 default 深灰调已废弃；data-tooltip-tone 属性保留但不再参与判断）
                    tip.dataset.tone = 'blue';
                    tip.style.cssText = 'position:fixed;z-index:10000000;background:rgba(9,88,217,0.96);color:#fff;border:1px solid rgba(255,255,255,0.22);padding:6px 8px;border-radius:6px;font-size:11px;line-height:1.5;box-shadow:0 4px 12px rgba(9,88,217,0.35);pointer-events:none;max-width:260px;word-break:break-word;white-space:normal;';
                    if (this.dataset.tooltipWarning) {
                        const warning = document.createElement('div');
                        warning.textContent = this.dataset.tooltipWarning;
                        warning.style.cssText = 'color:#ffd666;margin-top:5px;font-weight:600;';
                        tip.appendChild(warning);
                    }
                    document.body.appendChild(tip);
                    const rect = this.getBoundingClientRect();
                    let left = rect.left;
                    let top = rect.top - tip.offsetHeight - 8;
                    // 超出视口左侧/上方时翻转
                    if (left + tip.offsetWidth > window.innerWidth) left = rect.right - tip.offsetWidth;
                    if (left < 0) left = 0;
                    if (top < 0) top = rect.bottom + 8;
                    tip.style.left = left + 'px';
                    tip.style.top = top + 'px';
                    this._dynTip = tip;
                });
                el.addEventListener('mouseleave', function () {
                    if (this._dynTip) { this._dynTip.remove(); this._dynTip = null; }
                });
            });
            // 【2.5.10】折叠说明条（底部计费/价格 + 三个考试参数的说明，通用绑定）
            // 标题优先取 data-label，未标注时回退到旧的「计费/价格」两档文案
            panel.querySelectorAll('.price-note-toggle').forEach((btn) => {
                btn.addEventListener('click', () => {
                    const note = btn.dataset.note;
                    const body = btn.closest('#exam-advanced-controls, #ai-helper-panel').querySelector('.price-note-body[data-note="' + note + '"]');
                    if (!body) return;
                    const open = body.classList.toggle('open');
                    const label = btn.dataset.label || (note === 'fee' ? '💡 计费说明' : '💰 价格说明');
                    // 带 data-label-open 的是标题行紧凑按钮：收起态用短标题，展开态换成另一短标题
                    const openLabel = btn.dataset.labelOpen || null;
                    btn.textContent = open
                        ? (openLabel || label + '（点击收起）')
                        : (openLabel ? label : label + '（点击展开）');
                });
            });

            // 「已答跳过」按钮（1.2.2 同步）：账本记在本机，切换不影响已答记录
            const skipBtn = panel.querySelector('#skip-answered-btn');
            const syncSkipBtn = () => {
                const on = !!currentConfig.skipAnswered;
                const n = (() => { try { return AnsweredStore.count(); } catch (e) { return 0; } })();
                skipBtn.textContent = `跳过已答: ${on ? '开' : '关'}` + (on && n ? ` (${n})` : '');
                skipBtn.style.background = on ? '#173f82' : 'rgba(0,0,0,0.06)';
                skipBtn.style.color = on ? '#fff' : '#666';
                skipBtn.style.fontWeight = on ? 'bold' : 'normal';
            };
            syncSkipBtn();
            skipBtn.addEventListener('click', async (ev) => {
                if (ev && ev.shiftKey) {
                    AnsweredStore.clear();
                    try { CourseProgress.reset(); } catch (e) {}
                    syncSkipBtn();
                    utils.showMessage('已清空「已答账本」：下次进节会重新提交全部题目', 'success', 4000);
                    Logger.milestone('清空已答账本');
                    return;
                }
                if (FullCourseRunner._running || CollectTrip.busy) {
                    utils.showMessage('请先停止答题或等待采集结束，再切换跳过已答', 'warning');
                    return;
                }
                if (currentConfig.skipAnswered) {
                    skipBtn.disabled = true;
                    let confirmed;
                    try {
                        confirmed = await confirmCourseAction("确定关闭“跳过已答”？","“已答”指本机脚本提交后，平台接口返回成功并记录的题目。关闭后，每次重新启动答题（包括刷新网页后再次启动）都会全量重新答题、提交，消耗大量额度。",'保留开启','确认关闭');
                    } finally { skipBtn.disabled = false; }
                    if (!confirmed) return;
                }
                currentConfig.skipAnswered = !currentConfig.skipAnswered;
                CourseProgress.paint();
                CourseProgress.paintAnswer();
                GM_setValue('skipAnswered', currentConfig.skipAnswered);
                syncSkipBtn();
                utils.showMessage(currentConfig.skipAnswered
                    ? '已答跳过：开（提交成功的题下次不再重发）'
                    : '已答跳过：关（恢复每次进节全量重发）', 'info', 4000);
                Logger.milestone('已答跳过 = ' + (currentConfig.skipAnswered ? '开' : '关'));
            });

            // 一键完成课程中所有题目：抓题 → 答题 → 提交 一条龙（账本命中自动跳过，重跑即补失败）
            // 跑动中按钮变「停止本轮」：点击即停，当前这题走完即止
            panel.querySelector('#one-key-btn').addEventListener('click', () => {
                if (FullCourseRunner._running) {
                    FullCourseRunner.stop();
                    utils.showMessage('收到停止指令：当前这题走完即止，已取答案保留在盘', 'info');
                    return;
                }
                FullCourseRunner._rounds = 0;      // 手动点击允许重跑
                FullCourseRunner.start('一键完成');
            });

            // 开关状态同步：checkbox → switch-track 圆点
            const syncSwitchState = () => {
                panel.querySelectorAll('.switch-wrap input[type="checkbox"]').forEach(el => {
                    const track = el.nextElementSibling;
                    if (track && track.classList.contains('switch-track')) track.classList.toggle('on', el.checked);
                });
            };
            syncSwitchState();

            // 复选框即时保存：改动即写入 GM，刷新后保持
            const checkboxBindings = [
                { id: 'auto-submit-switch', key: 'autoSubmit' },
                { id: 'answer-window-switch', key: 'answerWindowOn' },
                { id: 'expand-chapters-switch', key: 'expandChapters' },
                { id: 'auto-play-switch', key: 'autoPlayVideo' },
                { id: 'auto-switch-video-switch', key: 'autoSwitchVideo' },
                
            ];
            checkboxBindings.forEach(({ id, key }) => {
                const el = panel.querySelector('#' + id);
                if (!el) return;
                el.addEventListener('change', () => {
                    currentConfig[key] = el.checked;
                    // 【2.5.21】考试两键为会话态：只改内存、不写盘，刷新即回默认（关）
                    if (key !== 'examEnabled' && key !== 'examAutoSubmit') GM_setValue(key, el.checked);
                    // 实时副作用
                    if (key === 'expandChapters') {
                        el.checked ? ChapterExpander.startChapterObserver() : ChapterExpander.stopChapterObserver();
                        VideoController._allDone = false;   // 范围变了 → 解除收工锁，允许继续
                    }
                    if (key === 'autoPlayVideo') {
                        el.checked ? VideoController.startNoPauseGuard() : VideoController.stopNoPauseGuard();
                    }
                    if (key === 'autoPlayVideo' && el.checked) {
                        Pusher.start();   // 3.0：开关打开即由推进器接管（旧的 initAutoPlay 不再参与自动切课）
                    }
                    if (key === 'answerWindowOn') {
                        AnswerWindow.setOn(el.checked);
                    }
                    if (key === 'autoSubmit') {
                        // 提交闸门：submit worker 在暂停态每 500ms 查一次这里，开 = 自动继续交
                        Logger.milestone('自动提交已' + (el.checked ? '打开（继续交卷）' : '关闭（只答题不提交，答案落盘保留）'));
                    }
                    if (key === 'examAutoSubmit') {
                        ExamBatchProcessor.syncSubmitUI();
                    }
                    syncSwitchState();
                    utils.showMessage('已保存', 'info');
                });
            });

            // 考试提交槽位：自动提交开关 ↔ 两枚手动按钮（填入答案 / 提交本次考试，同一 250ms 交叉过渡）
            const examFillBtn = panel.querySelector('#exam-fill-btn');
            if (examFillBtn) {
                examFillBtn.addEventListener('click', async () => {
                    if (examFillBtn.dataset.state === 'submitting') return;
                    if (!ExamBatchProcessor.answers || !ExamBatchProcessor.answers.size) {
                        utils.showMessage('暂无已获取的答案（可先跑一轮批量答题）', 'warning');
                        return;
                    }
                    examFillBtn.dataset.state = 'submitting';
                    ExamBatchProcessor.syncSubmitUI();
                    let ok = false;
                    try {
                        ok = await ExamBatchProcessor.manualFill();
                    } catch (error) {
                        Logger.add('error', '填入答案异常: ' + (error.message || error));
                        utils.showMessage('填入答案异常：' + (error.message || error), 'error');
                    }
                    examFillBtn.dataset.state = 'idle';
                    ExamBatchProcessor.syncSubmitUI();
                    // 【2.5.19】成败都不改按钮外观 —— 成功、失败一律回常态，只留 toast
                    if (ok) utils.showMessage('答案已填入考试页面（未提交）', 'success');
                });
            }
            const examManualSubmitBtn = panel.querySelector('#exam-manual-submit-btn');
            if (examManualSubmitBtn) {
                examManualSubmitBtn.addEventListener('click', async () => {
                    if (examManualSubmitBtn.dataset.state === 'submitting') return;
                    examManualSubmitBtn.dataset.state = 'submitting';
                    ExamBatchProcessor.syncSubmitUI();
                    let result = false;
                    try {
                        result = await ExamBatchProcessor.manualSubmit();
                    } catch (error) {
                        Logger.add('error', '手动提交异常: ' + (error.message || error));
                        utils.showMessage('手动提交异常：' + (error.message || error), 'error');
                    }
                    // true=已提交；'blocked'=被前置条件拦下（没真提交）；false=提交失败
                    // 【2.5.19】成败都不改按钮外观 —— 一律回常态，只留 toast
                    examManualSubmitBtn.dataset.state = 'idle';
                    ExamBatchProcessor.syncSubmitUI();
                    if (result === true) utils.showMessage('考试已确认提交', 'success');
                });
            }
            ExamBatchProcessor.syncExamModeUI();

            // 【2.5.18】重试未答出题目：只把上一轮没拿到答案的题再跑一遍（已答出的不再重复请求、不重复扣费）
            const examRetryMissingBtn = panel.querySelector('#exam-retry-missing-btn');
            if (examRetryMissingBtn) {
                examRetryMissingBtn.addEventListener('click', () => {
                    ExamBatchProcessor.retryMissing();
                });
            }
            // 【2.5.7】清除考试数据：一键清掉本机保存的答案 / 批次进度 / 统计读数
            const examClearStoreBtn = panel.querySelector('#exam-clear-store-btn');
            if (examClearStoreBtn) {
                examClearStoreBtn.addEventListener('click', () => {
                    ExamBatchProcessor.clearStoredData();
                });
            }

            const speedSelect=panel.querySelector('#video-speed'),speedLabel=panel.querySelector('#video-speed-label');
            if(speedSelect){
                let accepted=clampVideoSpeed(currentConfig.videoSpeed),confirming=false;
                const preview=()=>{if(speedLabel)speedLabel.textContent=clampVideoSpeed(speedSelect.value)+'x';};
                const apply=value=>{currentConfig.videoSpeed=value;GM_setValue('videoSpeed',value);VideoController.setSpeed(value);speedSelect.value=value;preview();};
                preview();speedSelect.addEventListener('input',preview);
                speedSelect.addEventListener('change',async()=>{
                    if(confirming)return;
                    const value=clampVideoSpeed(speedSelect.value);
                    if(value===accepted)return;
                    if(value<2||value>3){
                        confirming=true;speedSelect.disabled=true;
                        let yes=false;
                        try{yes=await confirmCourseAction('确定使用 '+value+'× 倍速？','建议使用 2×–3×。高倍速可能导致平台学习进度漏记，视频播放完毕后仍需补看。','返回建议区间','仍使用此倍速');}
                        finally{confirming=false;speedSelect.disabled=false;}
                        if(!yes){apply(accepted>=2&&accepted<=3?accepted:3);accepted=currentConfig.videoSpeed;return;}
                    }
                    apply(value);accepted=value;
                    utils.showMessage('倍速已设为 '+value+'x','info');
                });
            }

            // 【2.5.12】考试参数由滑块改为数字输入框：失焦 / 回车即夹紧写盘。
            // clamp 是唯一取值入口，非法或越界输入一律回填成合法值（不做「确认」二次交互）
            const examNumberBindings = [
                { id: 'exam-batch-size', key: 'examBatchSize', clamp: clampExamBatchSize, unit: '题', name: '单轮题数' },
                { id: 'exam-concurrency', key: 'examConcurrency', clamp: clampExamConcurrency, unit: '轮', name: '单次提交轮数' },
                { id: 'exam-timeout', key: 'examRequestTimeout', clamp: clampExamRequestTimeout, unit: '秒', name: '等待超时' }
            ];
            examNumberBindings.forEach(({ id, key, clamp, unit, name }) => {
                const input = panel.querySelector('#' + id);
                if (!input) return;
                const commit = (announce) => {
                    const value = clamp(input.value);
                    const changed = value !== currentConfig[key];
                    currentConfig[key] = value;
                    GM_setValue(key, value);
                    input.value = value;
                    if (typeof ExamBatchProcessor !== 'undefined' && ExamBatchProcessor.refreshPlanUI) ExamBatchProcessor.refreshPlanUI();
                    if (announce && changed) utils.showMessage(`${name}已设为 ${value} ${unit}`, 'info');
                };
                input.addEventListener('change', () => commit(true));
                input.addEventListener('blur', () => commit(false));
                input.addEventListener('keydown', event => {
                    if (event.key === 'Enter') { commit(true); input.blur(); }
                });
            });

            // 【2.5.12】「开始考试」按钮 —— 原「考试模式」开关的按钮形态，语义不变（是否处理考试的总闸门）
            // 【2.5.23】补「就地起跑」分支：此前这里只翻转开关，对「已经打开的这场考试」无能为力，
            //           用户必须先点「开始考试」再打开考试，或只能点「一键完成」才能起跑。
            //           现在开启闸门的同时若能找到进行中的考试，就直接开跑（不套预设、不开自动提交，保持本按钮语义）。
            const examStartBtn = panel.querySelector('#exam-start-btn');
            if (examStartBtn) {
                examStartBtn.addEventListener('click', () => {
                    const willEnable = !currentConfig.examEnabled;
                    currentConfig.examEnabled = willEnable;
                    // 【2.5.21】会话态：不写盘，刷新后回到关闭
                    ExamBatchProcessor.syncExamModeUI();

                    if (!willEnable) {
                        ++ExamBatchProcessor.runId;
                        ExamBatchProcessor.aborted = true;
                        ExamBatchProcessor.running = false;
                        ExamBatchProcessor.runningBatches = 0;
                        ExamBatchProcessor.abortReason = '考试答题已暂停';
                        ExamBatchProcessor.persist();
                        ExamBatchProcessor.updateStatus('考试答题已暂停');
                        utils.showMessage('已停止考试模式：不再自动处理新的考试', 'info');
                        return;
                    }

                    // 开启闸门时：若此刻已在进行中的考试里，就地起跑（与「一键完成」第 4 步同源）
                    const vm = ExamBatchProcessor.findActiveExamVm();
                    const recordId = vm ? String(vm.recordId || '') : '';
                    if (vm && recordId) {
                        if (ExamBatchProcessor.running) {
                            utils.showMessage('考试模式已开启；已在答题中，无需重复起跑', 'info');
                            return;
                        }
                        const saved = ExamStore.read();
                        const alreadySubmitted = (saved && String(saved.recordId) === recordId && saved.submitted) || ExamBatchProcessor.submitted;
                        if (alreadySubmitted) {
                            utils.showMessage('考试模式已开启<br>检测到本场考试已提交过；如需重跑请先「清除考试数据」', 'warning', 8000);
                            return;
                        }
                        // 起跑前置条件（3.1.0 开关精简后只剩考试开关本身）
                        Logger.milestone('开始考试：检测到进行中的考试，立即开始答题');
                        utils.showMessage('检测到进行中的考试，立即开始答题', 'success', 6000);
                        ExamBatchProcessor.run(vm.records, recordId).catch(error => {
                            ExamBatchProcessor.running = false;
                            ExamBatchProcessor.errors.push(`批量答题异常：${error.message || error}`);
                            ExamBatchProcessor.updateStatus('运行失败');
                        });
                        return;
                    }

                    utils.showMessage('已开启考试模式：进入考试即自动答题' + (currentConfig.examAutoSubmit ? '并自动提交' : '；答完请到面板手动提交'), 'info');
                });
            }

            // 【2.5.12】「一键完成」：套用推荐参数 + 开自动提交 + 开考试模式；已在考场则立即起跑
            const examOneClickBtn = panel.querySelector('#exam-oneclick-btn');
            if (examOneClickBtn) {
                examOneClickBtn.addEventListener('click', () => { ExamBatchProcessor.oneClickComplete(); });
            }

            // 「一键完成课程中所有题目」「采集错题」等按钮绑定（旧的 全课抓题/全课提交/处理当前题目 已并入一键）

            startCourseButtonParticles(panel.querySelector('#one-key-btn'));
            panel.querySelector('#collect-mistakes-btn').addEventListener('click', () => CollectTrip.start());
            panel.querySelector('#clear-review-data-btn').addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (FullCourseRunner._running || CollectTrip.busy) {
                    utils.showMessage('请先等待采集或答题结束，再清空错题数据', 'warning');
                    return;
                }
                if (!confirm('确定清空本地错题数据？服务端题库和已答记录不受影响。')) return;
                currentConfig.reviewData = '{}';
                GM_setValue('reviewData', '{}');
                _reviewDataCacheKey = null;
                _reviewDataCache = null;
                this.updateReviewDebug();
                Logger.milestone('本地错题数据已清空');
                utils.showMessage('本地错题数据已清空', 'success');
            });

            // ⚙ 按钮：切换独立开发者面板
            panel.querySelector('#tutorial-toggle-btn').addEventListener('click', e => { e.stopPropagation(); CourseTutorial.toggle(); });
            panel.querySelector('#dev-toggle-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                DevPanel.setOpen(!DevPanel.isOpen);
            });
        },

        startPopupObserver: function() {
            if (popupObserver) return;

            // 找到页面上可见的、未处理过的答题弹窗（视频+考试）
            const findUnprocessedPopup = () => {
                const allPopups = document.querySelectorAll('.ant-modal-wrap');
                for (const popup of allPopups) {
                    const style = window.getComputedStyle(popup);
                    if (style.display === 'none' || style.visibility === 'hidden') continue;
                    if (popup.getBoundingClientRect().width === 0) continue;

                    // 情况A：考试弹窗（依赖 .ant-form + 第X题格式）
                    if (currentConfig.examEnabled && ExamProcessor.isExamModal(popup)) {
                        if (examProcessing) continue; // 上一题还在处理中
                        const form = popup.querySelector('.ant-form');
                        const row1 = form.children[1];
                        const currentText = row1 ? row1.textContent.trim() : '';
                        if (currentText === lastQuestionText && lastQuestionText !== '') continue;
                        return { popup, titleText: currentText, isExam: true };
                    }

                    // 情况B：视频弹窗（依赖 .sub-title）
                    const titleEl = popup.querySelector('.sub-title');
                    if (!titleEl) continue;
                    const popupText = popup.textContent;
                    if (!popupText.includes('判断题') && !popupText.includes('单选题') && !popupText.includes('多选题')) continue;
                    const currentText = titleEl.textContent.trim();
                    if (currentText === lastQuestionText && lastQuestionText !== '') continue;
                    return { popup, titleText: currentText, isExam: false };
                }
                return null;
            };

            // 统一的处理入口
            const tryProcess = () => {
                const result = findUnprocessedPopup();
                if (result) {
                    lastQuestionText = result.titleText;
                    const label = result.isExam ? '考试弹窗' : '答题弹窗';
                    utils.log(`检测到${label}，自动处理:`, result.titleText.substring(0, 30));
                    setTimeout(() => {
                        const s = window.getComputedStyle(result.popup);
                        if (s.display !== 'none' && s.visibility !== 'hidden') {
                            if (result.isExam) {
                                // 单题考试流程已停用：考试题目一律交给 ExamBatchProcessor 批量处理
                                // if (!ExamBatchProcessor.isActive()) ExamProcessor.processExamQuestion(result.popup);
                                utils.log('考试弹窗已交由批量答题处理（单题流程停用）');
                            } else if (VideoApiAnswer.enabled()) {
                                // 【3.1.0 解耦】视频弹窗不再触发「本节答题」。
                                // 答题已由 FullCourseRunner 按章接管（抓题 → 逐章取答案 → 逐章提交），
                                // 本节弹窗只做两件事：关掉、让视频继续播，避免两套提交逻辑抢同一个题号。
                                Logger.add('info', '视频弹窗：答题已由全课流程接管，本节弹窗直接关闭');
                                VideoApiAnswer.closeVideoModal();
                            } else if (!currentConfig.reviewMode) {
                                Logger.milestone('开始处理视频弹窗题目');
                                QuestionProcessor.processQuestion(result.popup);
                            }
                        }
                    }, 500);
                }
            };

            // 方案A：MutationObserver 监听新增节点 + 属性变化
            popupObserver = new MutationObserver((mutations) => {
                for (const mutation of mutations) {
                    // childList：新弹窗容器被插入DOM（首次弹窗）
                    if (mutation.addedNodes.length > 0) {
                        for (const node of mutation.addedNodes) {
                            if (node.nodeType === 1 && (node.classList.contains('ant-modal-wrap') || node.querySelector('.ant-modal-wrap'))) {
                                tryProcess();
                                return;
                            }
                        }
                    }
                    // attributes：已有容器从隐藏变为可见（后续弹窗复用）
                    if (mutation.type === 'attributes' && mutation.target.nodeType === 1) {
                        const wrap = mutation.target.closest?.('.ant-modal-wrap') || mutation.target;
                        if (wrap.classList?.contains('ant-modal-wrap') || wrap.querySelector?.('.ant-modal-wrap')) {
                            tryProcess();
                            return;
                        }
                    }
                }
            });
            popupObserver.observe(document.body, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style', 'class']
            });

            // 方案B：轮询兜底（每2秒扫描一次，应对Observer漏掉的场景）
            popupPollingId = setInterval(tryProcess, 2000);

            utils.log('答题弹窗监听已启动（Observer + 轮询）');
        },

        stopPopupObserver: function() {
            if (popupObserver) { popupObserver.disconnect(); popupObserver = null; }
            if (popupPollingId) { clearInterval(popupPollingId); popupPollingId = null; }
        },

        // 更新面板授权状态显示
        updateReviewDebug: function() {
            const box = document.querySelector('#review-debug-data pre');
            if (!box) return;
            try { box.textContent = JSON.stringify(JSON.parse(currentConfig.reviewData || '{}'), null, 2); }
            catch (e) { box.textContent = '错题数据格式异常'; }
        },

        updateAnswerAccess: function() {
            const tab = document.getElementById('tab-answer');
            if (!tab) return;
            const locked = !AuthService.checkReady().ok;
            tab.classList.toggle('answer-locked', locked);
            tab.title = locked ? '激活卡密可用' : '';
            tab.querySelectorAll('button, input').forEach(el => { el.disabled = locked; });
            if (locked) AnswerWindow.hide();
        },

        updateAuthStatusUI: function() {
            this.updateAnswerAccess();
            const el = document.getElementById('auth-status-text');
            if (!el) return;
            const st = AuthService.getCachedStatus();
            if (!st || !st.card_key || st.card_key !== currentConfig.cardKey.trim()) {
                el.innerHTML = '<div style="font-size:12px;color:#999;">未激活</div>';
                return;
            }
            // 【2.8.3】换账号后缓存里的卡是别人的：不要继续显示绿色「已激活 + 余额」，
            // 否则用户会以为授权还在，一答题就被服务端顶回来。
            const mm = AuthService.accountMismatch();
            if (mm) {
                el.innerHTML = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">'
                    + '<span style="font-size:13px;font-weight:600;color:#d46b08;">● 已绑定其他账号</span></div>'
                    + '<div style="font-size:12px;line-height:1.7;color:#d46b08;">'
                    + '卡密绑定：' + mm.cached + '<br>当前登录：' + mm.current
                    + '<br>请登录绑定账号，或换用当前账号的卡密</div>';
                return;
            }
            const isBind = st.type === 'bind';
            // 状态 + 类型（bind 带账号）
            let head = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">'
                + '<span style="font-size:13px;font-weight:600;color:#389e0d;">● 已激活</span>'
                + '<span style="font-size:13px;color:#666;">' + (isBind ? '绑定账号型' : '额度型')
                + (isBind && st.account_id ? '（' + st.account_id + '）' : '') + '</span></div>';
            // 算力 + 约可答（bind 与 quota 都有）；「算力」标签与「授权卡密」label 完全一致（13px/500/#555），单位分跟随
            // 点击可切换：余额（默认）↔ 总量
            const power = st.power != null ? st.power : (st.balance_cent || 0);
            const est = st.est_questions != null ? st.est_questions : '';
            const totalPower = st.total_power != null ? st.total_power : (power + (st.total_used_cent || 0));
            // 总量题数：优先用后端字段；旧缓存缺字段时用相同口径 1.9 分/道 兜底计算
            const totalEst = st.total_est_questions != null ? st.total_est_questions : Math.floor(totalPower / 1.9);
            const viewBall = this.powerView !== 'total';
            const viewPower = viewBall ? power : totalPower;
            const viewEst = viewBall ? est : totalEst;
            const viewLabel = viewBall ? '余额' : '总量';
            let rows = '<div style="display:flex;justify-content:space-between;align-items:center;min-height:24px;">'
                + '<span style="font-size:13px;font-weight:500;color:#555;">' + viewLabel + '</span>'
                + '<span data-power-toggle style="font-size:13px;font-weight:500;color:#1890ff;cursor:pointer;" title="点击切换 余额/总量">' + viewPower + ' 分' + (viewEst !== '' ? ' · 约 ' + viewEst + ' 道' : '') + ' ⇄</span></div>';
            // 到期行：bind 与 quota 通用（quota 自 2026-10-13 起也是限时卡，服务端激活时定格 90 天）。
            // 未激活过的卡 expires_at 为空 ⇒ 不渲染该行（与「不限期的旧额度卡」一致）。
            if (st.expires_at) {
                rows += '<div style="display:flex;justify-content:space-between;align-items:center;min-height:24px;">'
                    + '<span style="font-size:13px;font-weight:500;color:#555;">到期</span>'
                    + '<span style="font-size:13px;font-weight:500;color:#555;">' + (st.expires_at || '').slice(0, 10) + '</span></div>';
            }
            // 上游状态（服务端返回：rich=富裕 / warn=告急 / none=正常，作为独立一行）
            let up = '';
            if (st.upstream_status === 'warn') {
                up = '<div style="display:flex;justify-content:space-between;align-items:center;min-height:24px;">'
                    + '<span style="font-size:13px;font-weight:500;color:#555;">上游</span>'
                    + '<span style="font-size:13px;font-weight:500;color:#d46b08;">⚠️ 告急</span></div>';
            } else if (st.upstream_status === 'rich') {
                up = '<div style="display:flex;justify-content:space-between;align-items:center;min-height:24px;">'
                    + '<span style="font-size:13px;font-weight:500;color:#555;">上游</span>'
                    + '<span style="font-size:13px;font-weight:500;color:#389e0d;">富裕</span></div>';
            }
            el.innerHTML = head + rows + up;
        }
    };

    /* ===== 【临时停用 2026-11-05 19:15】开屏（启动门）模块整体注释掉，后续再调。
       恢复方法：删掉本段起止的块注释符号，并在 init() 末尾把 startEngine() 换回 StartupGate.show()。
    // ============================ 启动门（全屏遮罩 + 粒子太阳） ============================
    // 【3.0.0】进入页面先过一道门：整屏压暗，控制面板与 CTA 浮在暗层之上。
    // "开始刷课"= 打开自动播放+自动答题并开跑；"先不了"= 只关这两个开关。
    const StartupGate = {
        mask: null,        // 遮罩 div：position:fixed; inset:0，z-index 低于面板，clip-path 挖洞
        canvas: null,      // 粒子 canvas：pointer-events:none 全屏，z-index 高于遮罩、低于面板
        cta: null,         // 主 CTA 卡片（含「开始刷课？」与「先不了」），位于面板正下方
        ctx: null,         // canvas 2d 上下文
        rafId: null,       // requestAnimationFrame 句柄，门关时置空
        particles: [],     // 当前在飞的粒子数组（sunEffect 关闭时恒为空）
        resizeObs: null,   // 监听面板尺寸变化（含开发者面板开合）
        mutObs: null,      // 监听面板 class/style 变化（拖拽结束、展开收起、开合）
        onResize: null,    // window resize 回调引用（便于移除）
        // 粒子环带：从面板外沿向外辐射
        bandInner: 18,
        bandOuter: 160,
        // 太阳粒子特效：bdm 2026-11-05 判定视觉不佳，先关；改 true 即恢复（画布/动画整套会跟着建或跳过）
        sunEffect: false,

        // 显示启动门：建遮罩 / canvas / CTA，启动动画，挂重算监听
        show: function() {
            if (this.mask) return;   // 已显示则不再重复建（刷新即新实例，天然每窗口独立）
            const panel = document.getElementById('ai-helper-panel');
            if (!panel) return;

            // 遮罩：整屏压暗并吃掉点击（面板与 CTA 层级更高，照常可交互）
            this.mask = document.createElement('div');
            this.mask.id = 'startup-gate-mask';
            this.mask.style.cssText = 'position:fixed;inset:0;z-index:9999997;'
                + 'background:rgba(6,8,16,0.66);';
            document.body.appendChild(this.mask);

            // 粒子画布：覆盖全屏，仅画在环带内，不拦截任何点击（特效关闭时整块不建）
            if (this.sunEffect) {
                this.canvas = document.createElement('canvas');
                this.canvas.id = 'startup-gate-canvas';
                this.canvas.style.cssText = 'position:fixed;inset:0;z-index:9999998;pointer-events:none;';
                this.ctx = this.canvas.getContext('2d');
                document.body.appendChild(this.canvas);
            }

            // 主 CTA 卡片：面板正下方、居中于面板；整块（除「先不了」）点击 = 开始刷课
            this.cta = document.createElement('div');
            this.cta.id = 'startup-gate-cta';
            this.cta.style.cssText = 'position:fixed;z-index:9999999;cursor:pointer;'
                + 'background:rgba(22,26,40,0.94);border:1px solid rgba(120,170,255,0.45);'
                + 'border-radius:16px;padding:14px 22px;text-align:center;color:#fff;'
                + 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;'
                + 'box-shadow:0 10px 32px rgba(0,0,0,0.45),0 0 0 1px rgba(0,0,0,0.2);user-select:none;box-sizing:border-box;';
            this.cta.innerHTML =
                '<div style="font-size:20px;font-weight:700;line-height:1.3;">开始刷课？</div>'
                + '<div style="font-size:13px;opacity:0.65;margin-top:4px;">点击以开始</div>'
                + '<button id="startup-gate-decline" style="margin-top:12px;font-size:12px;'
                + 'color:rgba(255,255,255,0.7);background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.22);'
                + 'border-radius:10px;padding:5px 14px;cursor:pointer;">先不了</button>';
            document.body.appendChild(this.cta);

            // 事件：整块 CTA 点击 = 开始刷课（「先不了」按钮单独拦下）
            this.cta.addEventListener('click', (e) => {
                if (e.target && e.target.id === 'startup-gate-decline') return;
                this.start();
            });
            this.cta.querySelector('#startup-gate-decline').addEventListener('click', (e) => {
                e.stopPropagation();
                this.decline();
            });

            // CTA 跟随面板：面板拖拽结束 / 展开收起 / 开发者面板开合 / 窗口 resize 都触发
            // —— 事件驱动，不轮询页面状态。
            this.resizeObs = new ResizeObserver(() => this.recompute());
            this.resizeObs.observe(panel);
            const dev = document.getElementById('dev-panel');
            if (dev) this.resizeObs.observe(dev);
            // class 变化：拖拽结束（dragging 去掉）、展开收起（mini）、开发者面板开合（open）
            this.mutObs = new MutationObserver(() => this.recompute());
            this.mutObs.observe(panel, { attributes: true, attributeFilter: ['class', 'style'] });
            if (dev) this.mutObs.observe(dev, { attributes: true, attributeFilter: ['class', 'style'] });
            this.onResize = () => this.recompute();
            window.addEventListener('resize', this.onResize);

            this.recompute();
            if (this.sunEffect) this.loop();
        },

        // 实时摆位：CTA 贴在面板正下方并跟随面板走；粒子特效开着时顺带同步画布尺寸。
        // 遮罩做整屏压暗、不挖洞 —— 面板与 CTA 的 z-index 都高于遮罩，天然浮在上面，
        // 少一套 clip-path 几何，也避免拖拽面板时洞口撕裂。
        recompute: function() {
            const panel = document.getElementById('ai-helper-panel');
            if (!panel) return;
            const pr = panel.getBoundingClientRect();
            const W = window.innerWidth, H = window.innerHeight;

            // canvas 尺寸跟随视口（含 dpr）；粒子特效关闭时没有画布
            if (this.canvas) {
                const dpr = window.devicePixelRatio || 1;
                this.canvas.width = Math.floor(W * dpr);
                this.canvas.height = Math.floor(H * dpr);
                this.canvas.style.width = W + 'px';
                this.canvas.style.height = H + 'px';
                this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }

            // CTA 落在面板正下方、与面板同宽；贴底时上移避免溢出
            const cw = pr.width;
            let ctop = pr.bottom + 12;
            if (ctop + 122 > H) ctop = H - 122;
            this.cta.style.left = pr.left + 'px';
            this.cta.style.top = ctop + 'px';
            this.cta.style.width = cw + 'px';
        },

        // 粒子动画主循环：从面板外沿向外辐射、渐隐；维持 ~60 个
        loop: function() {
            const tick = () => {
                this.rafId = requestAnimationFrame(tick);
                const ctx = this.ctx;
                const W = window.innerWidth, H = window.innerHeight;
                ctx.clearRect(0, 0, W, H);
                const panel = document.getElementById('ai-helper-panel');
                if (!panel) return;
                const pr = panel.getBoundingClientRect();
                const cx = pr.left + pr.width / 2, cy = pr.top + pr.height / 2;
                const hx = pr.width / 2, hy = pr.height / 2;

                // 补充粒子到目标数
                while (this.particles.length < 60) this.spawn();

                for (let i = this.particles.length - 1; i >= 0; i--) {
                    const p = this.particles[i];
                    p.t += 1;
                    if (p.t >= p.life) { this.particles.splice(i, 1); continue; }
                    const e = p.t / p.life;                 // 0→1 进度
                    const r = this.bandInner + (this.bandOuter - this.bandInner) * e;
                    const x = cx + Math.cos(p.a) * (hx + r);
                    const y = cy + Math.sin(p.a) * (hy + r);
                    const alpha = (1 - e) * 0.85;
                    const rad = 1.6 + 2.4 * (1 - e);
                    const g = ctx.createRadialGradient(x, y, 0, x, y, rad * 3);
                    g.addColorStop(0, 'rgba(255,214,107,' + alpha + ')');
                    g.addColorStop(1, 'rgba(255,150,40,0)');
                    ctx.fillStyle = g;
                    ctx.beginPath();
                    ctx.arc(x, y, rad * 3, 0, Math.PI * 2);
                    ctx.fill();
                }
            };
            this.rafId = requestAnimationFrame(tick);
        },

        // 生成一个从面板外沿向外飞的粒子
        spawn: function() {
            const a = Math.random() * Math.PI * 2;
            this.particles.push({
                a: a,
                t: 0,
                life: 40 + Math.floor(Math.random() * 40)   // 帧数：约 0.7~1.3s
            });
        },

        // 「开始刷课」：打开自动播放（内存 + GM）+ 开跑引擎
        // 【3.1.0】「自动答题」开关已删，答题恒跑，这里只管视频
        start: function() {
            currentConfig.autoPlayVideo = true;
            GM_setValue('autoPlayVideo', true);
            this.close();
            if (typeof startEngine === 'function') startEngine();
        },

        // 「先不了」：只关自动播放
        decline: function() {
            currentConfig.autoPlayVideo = false;
            GM_setValue('autoPlayVideo', false);
            this.close();
        },

        // 关门：停 rAF、移除 DOM、卸监听（不留常驻动画与残留节点）
        close: function() {
            if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
            if (this.resizeObs) { this.resizeObs.disconnect(); this.resizeObs = null; }
            if (this.mutObs) { this.mutObs.disconnect(); this.mutObs = null; }
            if (this.onResize) { window.removeEventListener('resize', this.onResize); this.onResize = null; }
            this.particles = [];
            if (this.mask) { this.mask.remove(); this.mask = null; }
            if (this.canvas) { this.canvas.remove(); this.canvas = null; this.ctx = null; }
            if (this.cta) { this.cta.remove(); this.cta = null; }
        }
    };
    ===== 开屏模块到此结束 ===== */

    // ============================ 开发者独立面板 ============================
    const DevPanel = {
        isOpen: false,
        animation: null,
        motionEffects: [],
        clearMotion: function(panel) {
            // 开合收尾只还原布局，不触发高级 UI 共用的 padding 等外观过渡。
            const transition = panel.style.transition;
            panel.style.transition = 'none';
            if (this.animation) this.animation.cancel();
            this.animation = null;
            this.motionEffects.forEach(effect => effect.cancel());
            this.motionEffects = [];
            const content = panel.querySelector('.dev-morph-content');
            if (content) content.replaceWith(...content.childNodes);
            panel.querySelector('.dev-morph-icon')?.remove();
            panel.classList.remove('dev-morphing');
            void panel.offsetHeight;
            panel.style.transition = transition;
        },
        setOpen: function(open) {
            const answer = this === AnswerWindow;
            const tutorial = this === CourseTutorial;
            const panel = document.getElementById(answer ? 'ls3-answer-window' : tutorial ? 'course-tutorial' : 'dev-panel');
            const button = answer ? document.querySelector('#answer-window-switch + .switch-track') : document.getElementById(tutorial ? 'tutorial-toggle-btn' : 'dev-toggle-btn');
            if (!panel || !button || open === this.isOpen) return;
            const entryColor = getComputedStyle(button).backgroundColor;
            utils.resetPanelDepth(panel);
            this.isOpen = open;
            button.setAttribute('aria-expanded', String(open));
            if (open) button.style.background = 'rgba(24,144,255,0.35)';
            // 反向点击保留外壳的形状、位置和内容显露进度。
            const properties = ['transform', 'width', 'height', 'borderRadius', 'backgroundColor', 'boxShadow'];
            const readShell = () => {
                const style = getComputedStyle(panel);
                return Object.fromEntries(properties.map(key => [key, style[key]]));
            };
            const current = this.animation && readShell();
            const oldContent = panel.querySelector('.dev-morph-content');
            const contentOpacity = oldContent ? getComputedStyle(oldContent).opacity : (open ? 0 : 1);
            const oldIcon = panel.querySelector('.dev-morph-icon');
            const iconOpacity = oldIcon ? getComputedStyle(oldIcon).opacity : (open ? 1 : 0);
            const oldAnchor = this.motionEffects[2]?.effect.target;
            const anchorOpacity = oldAnchor ? getComputedStyle(oldAnchor).opacity : (open ? 0 : 1);
            this.clearMotion(panel);
            panel.dataset.__physicsRunning = '';
            panel.classList.remove('squash');
            if (open) panel.classList.add('dev-measuring');
            panel.classList.add('open');
            panel.inert = !open;
            if (open) {
                if (answer || tutorial) this.render();
                else { this.refreshLog(); this.updatePromptPreview(); }
                // 隐藏时 Tab 高度为 0；先完成实际布局，避免把高度过渡的起点当成展开终点。
                if (!answer) { this.syncUiSubTabs(panel); this.syncActiveTab(panel); }
                void panel.offsetHeight;
                panel.classList.remove('dev-measuring');
            } else if (panel.contains(document.activeElement)) {
                button.focus({ preventScroll: true });
            }
            const finish = () => {
                panel.classList.toggle('open', open);
                this.clearMotion(panel);
                // 外壳先以选中态颜色落回入口，再由按钮自身过渡恢复常态。
                button.style.background = '';
            };
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !currentConfig.tabAnimEnabled) {
                finish();
                return;
            }
            const rect = panel.getBoundingClientRect();
            if (answer) {
                panel.style.left = rect.left + 'px'; panel.style.top = rect.top + 'px';
                panel.style.right = 'auto'; panel.style.bottom = 'auto';
            }
            let anchor = button;
            let source = anchor.getBoundingClientRect();
            // 主面板收起时，回到仍可见的主面板入口。
            if (!source.width || !source.height || source.right <= 0 || source.left >= innerWidth || source.bottom <= 0 || source.top >= innerHeight || getComputedStyle(button).visibility === 'hidden') {
                anchor = document.getElementById('ai-helper-panel');
                source = anchor.getBoundingClientRect();
            }
            const style = getComputedStyle(panel);
            const anchorStyle = getComputedStyle(anchor);
            const expanded = { ...readShell(), transform: 'none', width: rect.width + 'px', height: rect.height + 'px' };
            const folded = {
                transform: `translate(${source.left - rect.left}px, ${source.top - rect.top}px)`,
                width: source.width + 'px', height: source.height + 'px',
                borderRadius: Math.min(parseFloat(anchorStyle.borderRadius), source.width / 2, source.height / 2) + 'px',
                backgroundColor: anchor === button && open ? entryColor : anchorStyle.backgroundColor,
                boxShadow: anchorStyle.boxShadow
            };
            // 内容保持原字号和排版，只让外壳改变尺寸，避免文字被压扁。
            const content = document.createElement('div');
            content.className = 'dev-morph-content';
            content.style.width = (rect.width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth)) + 'px';
            content.style.height = (rect.height - parseFloat(style.borderTopWidth) - parseFloat(style.borderBottomWidth)) + 'px';
            content.style.padding = style.padding;
            content.append(...panel.childNodes);
            panel.appendChild(content);
            const icon = document.createElement('span');
            icon.className = 'dev-morph-icon';
            icon.textContent = anchor === button ? '⚙' : '✨';
            icon.style.fontSize = anchorStyle.fontSize;
            panel.appendChild(icon);
            panel.classList.add('dev-morphing');
            const duration = open ? 560 : 440;
            const timing = { duration, fill: 'both' };
            const from = current || (open ? folded : expanded);
            // 关闭先留出内容退场的时间，再把仍可见的外壳交还入口。
            this.animation = panel.animate(open ? [
                { ...from, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }, expanded
            ] : [
                { ...from, offset: 0 },
                { ...from, offset: 0.18, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' },
                folded
            ], timing);
            this.motionEffects = [
                content.animate(open ? [
                    { opacity: contentOpacity, offset: 0 },
                    { opacity: contentOpacity, offset: 0.38 },
                    { opacity: 1, offset: 0.85 }, { opacity: 1 }
                ] : [
                    { opacity: contentOpacity }, { opacity: 0, offset: 0.18 }, { opacity: 0 }
                ], timing),
                icon.animate(open ? [
                    { opacity: iconOpacity }, { opacity: 0, offset: 0.22 }, { opacity: 0 }
                ] : [
                    { opacity: iconOpacity }, { opacity: 0, offset: 0.18 }, { opacity: 0, offset: 0.78 }, { opacity: 1 }
                ], timing),
                anchor.animate(open ? [
                    { opacity: anchorOpacity }, { opacity: anchorOpacity, offset: 0.15 }, { opacity: 1, offset: 0.5 }, { opacity: 1 }
                ] : [
                    { opacity: anchorOpacity }, { opacity: 1, offset: 0.3 }, { opacity: 1, offset: 0.7 }, { opacity: 0, offset: 0.95 }, { opacity: 0 }
                ], timing)
            ];
            this.animation.onfinish = finish;
        },

        updateTabIndicator: function(panel) {
            const indicator = panel.querySelector('.dev-tab-indicator');
            const active = panel.querySelector('.dev-tab-btn.active');
            if (!indicator || !active) return;
            indicator.style.left = active.offsetLeft + 'px';
            indicator.style.width = active.offsetWidth + 'px';
        },

        syncActiveTab: function(panel) {
            this.updateTabIndicator(panel);
            const active = panel.querySelector('.dev-tab-btn.active');
            const view = panel.querySelector('.dev-tab-view');
            const content = active && panel.querySelector('#' + active.dataset.tab);
            if (view && content) view.style.height = content.offsetHeight + 'px';
        },

        syncUiSubTabs: function(panel) {
            const active = panel.querySelector('.dev-ui-sub-tab.active');
            const view = panel.querySelector('.dev-ui-sub-view');
            const track = panel.querySelector('.dev-ui-sub-track');
            const indicator = panel.querySelector('.dev-ui-sub-indicator');
            if (!active || !view) return;
            const tabs = [...panel.querySelectorAll('.dev-ui-sub-tab')];
            const index = tabs.indexOf(active);
            if (track) track.style.transform = 'translateX(' + (-index * 100) + '%)';
            if (indicator) {
                indicator.style.left = active.offsetLeft + 'px';
                indicator.style.width = active.offsetWidth + 'px';
            }
            const content = panel.querySelector('#ui-' + active.dataset.uiTab);
            if (content) view.style.height = content.offsetHeight + 'px';
        },

        create: function() {
            if (document.getElementById('dev-panel')) return;
            const panel = document.createElement('div');
            panel.id = 'dev-panel';
            panel.innerHTML = `
                <div class="dev-highlight"></div>
                <div class="dev-head">
                    <span>开发者设置</span>
                    <button class="close-btn" id="dev-close-btn">✕</button>
                </div>
                <div class="dev-body">
                    <div class="dev-tabs">
                        <span class="dev-tab-indicator"></span>
                        <button class="dev-tab-btn active" data-tab="tab-prompts">提示词</button>
                        <button class="dev-tab-btn" data-tab="tab-log">日志</button>
                        <button class="dev-tab-btn" data-tab="tab-ui">UI</button>
                        <button class="dev-tab-btn" data-tab="tab-exam-settings">考试</button>
                    </div>
                    <div id="tab-prompts" class="dev-tab-content active">
                        <div class="section-title">自定义 System 提示词（留空=按题型用默认）</div>
                        <textarea id="custom-prompt" placeholder="System提示词：控制AI角色与输出格式（所有题型通用）..." style="height:80px;">${currentConfig.customPrompt}</textarea>
                        <div class="section-title">自定义 User 提示词（可选，加在答题要求最前）</div>
                        <textarea id="custom-user-prompt" placeholder="User提示词：额外答题要求（留空=默认结构）..." style="height:80px;">${currentConfig.customUserPrompt}</textarea>
                        <div style="margin-top:4px;display:flex;gap:6px;">
                            <button id="save-prompts-btn" class="mini-btn" style="background:#1890ff;color:#fff;">保存提示词</button>
                            <button id="reset-prompts-btn" class="mini-btn" style="background:#1890ff;color:#fff;">恢复默认</button>
                        </div>
                        <div style="margin-top:4px;display:flex;gap:6px;">
                            <button id="test-prompt-btn" class="mini-btn" style="background:#1890ff;color:#fff;">🔍 测试连接(实际调用AI)</button>
                        </div>
                        <div id="test-prompt-result" style="display:none;margin-top:4px;font-size:11px;"></div>
                    </div>
                    <div id="tab-exam-settings" class="dev-tab-content"></div>
                    <div id="tab-log" class="dev-tab-content">
                        <div class="item">
                            <label>详细日志(含AI对话)</label>
                            <label class="switch-wrap">
                                <input type="checkbox" id="log-detail-switch" ${currentConfig.logDetail ? 'checked' : ''}>
                                <span class="switch-track"><i class="switch-knob"></i></span>
                            </label>
                        </div>
                        <textarea id="log-view" readonly placeholder="日志将在此显示..."></textarea>
                        <div style="margin-top:4px;display:flex;gap:6px;">
                            <button id="refresh-log-btn" class="mini-btn" style="background:#1890ff;color:#fff;">刷新</button>
                            <button id="clear-log-btn" class="mini-btn" style="background:#1890ff;color:#fff;">清空</button>
                        </div>
                    </div>
                    <div id="tab-ui" class="dev-tab-content">
                        <div class="dev-ui-sub-tabs">
                            <span class="dev-ui-sub-indicator"></span>
                            <button class="dev-ui-sub-tab active" data-ui-tab="appearance">外观</button>
                            <button class="dev-ui-sub-tab" data-ui-tab="tabs">Tab</button>
                            <button class="dev-ui-sub-tab" data-ui-tab="effects">动效</button>
                        </div>
                        <div class="dev-ui-sub-view"><div class="dev-ui-sub-track">
                        <section class="dev-ui-sub-content" id="ui-appearance">
                            <div class="item">
                                <label>高级ui</label>
                                <label class="switch-wrap">
                                    <input type="checkbox" id="dev-glass-blur-switch" ${currentConfig.glassBlur ? 'checked' : ''}>
                                    <span class="switch-track"><i class="switch-knob"></i></span>
                                </label>
                            </div>
                            <div class="item" style="flex-direction:column; align-items:stretch; gap:4px;">
                                <div style="display:flex; justify-content:space-between; align-items:center;">
                                    <label>模糊强度</label>
                                    <span id="dev-glass-blur-label" style="font-size:13px; color:#1890ff; font-weight:bold;">${currentConfig.glassBlurAmount}px</span>
                                </div>
                                <input type="range" id="dev-glass-blur-amount" min="8" max="48" step="1" value="${currentConfig.glassBlurAmount}">
                                <div style="display:flex; justify-content:space-between; font-size:11px; color:#999;"><span>轻</span><span>强</span></div>
                            </div>
                            <div class="item" style="flex-direction:column; align-items:stretch; gap:4px;">
                                <div style="display:flex; justify-content:space-between; align-items:center;">
                                    <label>白色面板透明度</label>
                                    <span id="dev-panel-opacity-label" style="font-size:13px; color:#1890ff; font-weight:bold;">${currentConfig.panelOpacity}%</span>
                                </div>
                                <input type="range" id="dev-panel-opacity" min="20" max="100" step="1" value="${currentConfig.panelOpacity}">
                                <div style="display:flex; justify-content:space-between; font-size:11px; color:#999;"><span>透</span><span>实</span></div>
                            </div>
                            <div class="item" style="flex-direction:column; align-items:stretch; gap:4px;">
                                <div style="display:flex; justify-content:space-between; align-items:center;">
                                    <label for="dev-depth-strength">立体效果幅度</label>
                                    <span id="dev-depth-strength-label" style="font-size:13px; color:#1890ff; font-weight:bold;">${currentConfig.depthStrength}%</span>
                                </div>
                                <input type="range" id="dev-depth-strength" min="0" max="500" step="10" value="${currentConfig.depthStrength}">
                                <div style="display:flex; justify-content:space-between; align-items:center; font-size:11px; color:#999;">
                                    <span>0% 静止 · 500% 最强</span>
                                    <button id="dev-depth-reset" class="mini-btn" type="button">恢复默认</button>
                                </div>
                            </div>
                        </section>
                        <section class="dev-ui-sub-content" id="ui-tabs">
                        <div class="item">
                            <label>Tab 切换动画</label>
                            <label class="switch-wrap">
                                <input type="checkbox" id="dev-tab-anim-switch" ${currentConfig.tabAnimEnabled ? 'checked' : ''}>
                                <span class="switch-track"><i class="switch-knob"></i></span>
                            </label>
                        </div>
                        <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                <label>Tab 拖拽弹性</label>
                                <label class="switch-wrap" title="自动：拉得越远追得越慢（物理联动） / 独立：远近与软硬分开调">
                                    <input type="checkbox" id="dev-spring-mode-switch" ${currentConfig.tabSpringMode === 'manual' ? 'checked' : ''}>
                                    <span class="switch-track"><i class="switch-knob"></i></span>
                                </label>
                            </div>
                            <div style="display:flex; justify-content:space-between; font-size:11px; color:#999;">
                                <span id="dev-spring-mode-label">自动（远=慢）</span>
                            </div>
                        </div>
                        <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                <label>拉伸距离</label>
                                <span id="dev-rubber-band-label" style="font-size:13px; color:#1890ff; font-weight:bold;">${currentConfig.tabRubberBand}px</span>
                            </div>
                            <input type="range" id="dev-rubber-band" min="0" max="400" step="10" value="${currentConfig.tabRubberBand}">
                            <div style="display:flex; justify-content:space-between; font-size:11px; color:#999;">
                                <span>0(硬边界)</span><span>400(拉伸)</span>
                            </div>
                        </div>
                        <div class="item" id="dev-k-item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                <label>弹簧软硬 K</label>
                                <span id="dev-k-label" style="font-size:13px; color:#1890ff; font-weight:bold;"></span>
                            </div>
                            <input type="range" id="dev-k-slider" min="2" max="100" step="1" value="25">
                            <div style="display:flex; justify-content:space-between; font-size:11px; color:#999;">
                                <span>软(0.02)</span><span>硬(1.00)</span>
                            </div>
                        </div>
                        </section>
                        <section class="dev-ui-sub-content" id="ui-effects">
                        <div class="item" style="flex-direction: column; align-items: stretch; gap: 4px;">
                            <div style="display:flex; justify-content:space-between; align-items:center;">
                                <label>额外动效</label>
                                <span style="font-size:11px; color:#999;">按需开启</span>
                            </div>
                            <div class="item" style="margin:0; display:flex; justify-content:space-between; align-items:center;">
                                <label for="dev-fun-jelly" style="font-size:12px;">按钮果冻按压</label>
                                <label class="switch-wrap"><input type="checkbox" id="dev-fun-jelly" ${currentConfig.funJelly ? 'checked' : ''}><span class="switch-track"><i class="switch-knob"></i></span></label>
                            </div>
                            <div class="item" style="margin:0; display:flex; justify-content:space-between; align-items:center;">
                                <label for="dev-fun-jelly-switch" style="font-size:12px;">开关液态小球</label>
                                <label class="switch-wrap"><input type="checkbox" id="dev-fun-jelly-switch" ${currentConfig.funJellySwitch ? 'checked' : ''}><span class="switch-track"><i class="switch-knob"></i></span></label>
                            </div>
                            <div class="item" style="margin:0; display:flex; justify-content:space-between; align-items:center;">
                                <label for="dev-fun-inertia" style="font-size:12px;">面板甩动+撞墙回弹</label>
                                <label class="switch-wrap"><input type="checkbox" id="dev-fun-inertia" ${currentConfig.funInertia ? 'checked' : ''}><span class="switch-track"><i class="switch-knob"></i></span></label>
                            </div>
                            <div class="item" style="margin:0; display:flex; justify-content:space-between; align-items:center;">
                                <label for="dev-fun-particles" style="font-size:12px;">拖拽/撞墙粒子</label>
                                <label class="switch-wrap"><input type="checkbox" id="dev-fun-particles" ${currentConfig.funParticles ? 'checked' : ''}><span class="switch-track"><i class="switch-knob"></i></span></label>
                            </div>
                            <div class="item" style="margin:0; display:flex; justify-content:space-between; align-items:center;">
                                <label for="dev-fun-waterball" style="font-size:12px;">水球彩蛋</label>
                                <label class="switch-wrap"><input type="checkbox" id="dev-fun-waterball" ${currentConfig.funWaterBall ? 'checked' : ''}><span class="switch-track"><i class="switch-knob"></i></span></label>
                            </div>
                        </div>
                        </section>
                        </div></div>
                    </div>
                </div>
            `;
            document.body.appendChild(panel);
            const examAdvanced = document.getElementById('exam-advanced-controls');
            if (examAdvanced) {
                examAdvanced.hidden = false;
                panel.querySelector('#tab-exam-settings').appendChild(examAdvanced);
            }
            // 高级UI/Tab动画与主面板同步
            if (currentConfig.glassBlur) panel.classList.add('panel-glass');
            if (currentConfig.tabAnimEnabled) panel.classList.add('tab-anim');
            // 开关轨道初始状态同步
            panel.querySelectorAll('.switch-wrap input[type="checkbox"]').forEach(el => {
                const track = el.nextElementSibling;
                if (track && track.classList.contains('switch-track')) track.classList.toggle('on', el.checked);
            });
            this.bindEvents(panel);
        },

        bindDrag: function(panel) {
            const owner = this;
            // 拖拽（rAF 节流，解决拖动卡顿）
            let dragging = false, ox = 0, oy = 0, dragRafId = null;
            let dragMoved = false, startClientX = 0, startClientY = 0;
            let lastPX = 0, lastPY = 0, lastPT = 0, vX = 0, vY = 0;
            // 整个面板可拖，排除 tab 按钮/textarea/复选框/按钮等交互元素
            const isInteractiveEl = (el) => !!el.closest('input, button, textarea, select, label, a, [data-tab]');
            const endDrag = () => {
                dragging = false;
                if (dragRafId) { cancelAnimationFrame(dragRafId); dragRafId = null; }
                panel.classList.remove('dragging');
                panel.style.transition = '';
                document.removeEventListener('mousemove', onDragMove);
                document.removeEventListener('mouseup', endDrag);
                const speed = Math.hypot(vX, vY);
                if (dragMoved && speed >= 60) {
                    if (speed >= 200) utils.emitParticles(lastPX, lastPY, Math.round((speed - 170) / 12));
                    utils.launchPanelPhysics(panel, () => vX, () => vY);
                }
                vX = vY = 0;
                setTimeout(() => { dragMoved = false; }, 0);
            };
            const onDragMove = (e) => {
                if (!dragging) return;
                e.preventDefault();
                const now = performance.now();
                if (!dragMoved && (Math.abs(e.clientX - startClientX) > 5 || Math.abs(e.clientY - startClientY) > 5)) {
                    dragMoved = true;
                    lastPX = e.clientX; lastPY = e.clientY; lastPT = now;
                }
                if (dragMoved) {
                    if (now - lastPT > 16) {
                        const dt = Math.max(1, now - lastPT);
                        vX = vX * 0.7 + ((e.clientX - lastPX) / dt * 1000) * 0.3;
                        vY = vY * 0.7 + ((e.clientY - lastPY) / dt * 1000) * 0.3;
                        lastPX = e.clientX; lastPY = e.clientY; lastPT = now;
                    }
                }
                if (dragRafId) return;
                dragRafId = requestAnimationFrame(() => {
                    dragRafId = null;
                    panel.style.left = (e.clientX - ox) + 'px';
                    panel.style.top = (e.clientY - oy) + 'px';
                });
            };
            panel.addEventListener('mousedown', e => {
                if (owner.animation) return;
                if (isInteractiveEl(e.target)) return;
                panel.dataset.__physicsRunning = '';  // 打断惯性循环，交给拖拽接管
                panel.classList.remove('squash');
                dragging = true;
                panel.classList.add('dragging');
                ox = e.clientX - panel.getBoundingClientRect().left;
                oy = e.clientY - panel.getBoundingClientRect().top;
                dragMoved = false;
                vX = vY = 0;
                lastPX = e.clientX; lastPY = e.clientY; lastPT = performance.now();
                panel.style.transition = 'none';
                document.addEventListener('mousemove', onDragMove);
                document.addEventListener('mouseup', endDrag);
            });

        },

        bindEvents: function(panel) {
            const highlight = panel.querySelector('.dev-highlight');
            // 果冻按钮
            panel.querySelectorAll('button').forEach(b => utils.jellyPress(b));

            // 关闭按钮
            panel.querySelector('#dev-close-btn').addEventListener('click', () => {
                DevPanel.setOpen(false);
            });

            this.bindDrag(panel);

            utils.bindPanelDepth(panel);

            // 内容包装（推拉动画：固定视口 + 平移 track）
            const devTabView = document.createElement('div');
            devTabView.className = 'dev-tab-view';
            const devTabTrack = document.createElement('div');
            devTabTrack.className = 'dev-tab-track';
            panel.querySelectorAll('.dev-tab-btn').forEach(btn => {
                const content = panel.querySelector('#' + btn.dataset.tab);
                if (content) devTabTrack.appendChild(content);
            });
            devTabView.appendChild(devTabTrack);
            panel.querySelector('.dev-tabs').after(devTabView);
            panel.querySelector('.dev-body').classList.add('panel-depth-layer');

            // UI 页子 tab：外观 / Tab / 动效，与介绍页相同的胶囊 + 横向轨道结构
            const uiSubTabs = panel.querySelectorAll('.dev-ui-sub-tab');
            const uiSubIndicator = panel.querySelector('.dev-ui-sub-indicator');
            const uiSubView = panel.querySelector('.dev-ui-sub-view');
            const uiSubTrack = panel.querySelector('.dev-ui-sub-track');
            const switchUiSubTab = (name) => {
                const btn = panel.querySelector('.dev-ui-sub-tab[data-ui-tab="' + name + '"]');
                const index = btn ? Array.from(uiSubTabs).indexOf(btn) : 0;
                uiSubTabs.forEach(tab => tab.classList.toggle('active', tab === btn));
                if (uiSubTrack && uiSubView) {
                    uiSubTrack.style.transform = 'translateX(' + (-index * 100) + '%)';
                    const content = panel.querySelector('#ui-' + name);
                    if (content) uiSubView.style.height = content.offsetHeight + 'px';
                }
                if (uiSubIndicator && btn) {
                    uiSubIndicator.style.left = btn.offsetLeft + 'px';
                    uiSubIndicator.style.width = btn.offsetWidth + 'px';
                }
                if (panel.classList.contains('open')) DevPanel.syncActiveTab(panel);
            };
            let uiSubJustDragged = false;
            uiSubTabs.forEach(btn => btn.addEventListener('click', (e) => {
                if (uiSubJustDragged && e.isTrusted) { uiSubJustDragged = false; return; }
                switchUiSubTab(btn.dataset.uiTab);
            }));
            switchUiSubTab('appearance');

            // UI 子 tab 复用主 tab 的拖拽、橡皮筋与弹簧参数。
            const uiSubTabsEl = panel.querySelector('.dev-ui-sub-tabs');
            const uiSubFollow = utils.createSpringFollower(v => { uiSubIndicator.style.left = v + 'px'; });
            let uiSubDragging = false, uiSubMoved = false, uiSubStartX = 0, uiSubStartLeft = 0;
            uiSubTabsEl.addEventListener('mousedown', (e) => {
                uiSubDragging = true; uiSubMoved = false;
                uiSubStartX = e.clientX;
                uiSubStartLeft = parseFloat(uiSubIndicator.style.left) || uiSubIndicator.offsetLeft || 0;
                uiSubFollow.reset(uiSubStartLeft);
            });
            document.addEventListener('mousemove', (e) => {
                if (!uiSubDragging) return;
                const dx = e.clientX - uiSubStartX;
                if (!uiSubMoved && Math.abs(dx) > 5) {
                    uiSubMoved = true;
                    uiSubIndicator.style.transition = 'none';
                }
                if (uiSubMoved) {
                    const maxLeft = uiSubTabsEl.clientWidth - uiSubIndicator.offsetWidth;
                    uiSubFollow.seek(utils.rubberBand(uiSubStartLeft + dx, 0, maxLeft));
                }
            });
            document.addEventListener('mouseup', () => {
                if (!uiSubDragging) return;
                uiSubDragging = false;
                if (!uiSubMoved) return;
                uiSubMoved = false;
                uiSubFollow.stop();
                uiSubIndicator.style.transition = '';
                const center = uiSubIndicator.offsetLeft + uiSubIndicator.offsetWidth / 2;
                let nearest = 0, distance = Infinity;
                uiSubTabs.forEach((tab, index) => {
                    const tabCenter = tab.offsetLeft + tab.offsetWidth / 2;
                    const gap = Math.abs(tabCenter - center);
                    if (gap < distance) { distance = gap; nearest = index; }
                });
                uiSubJustDragged = true;
                setTimeout(() => { uiSubJustDragged = false; }, 200);
                switchUiSubTab(uiSubTabs[nearest].dataset.uiTab);
            });

            // 标签页切换（胶囊滑块跟随 + 推拉动画，与主面板同步）
            const devIndicator = panel.querySelector('.dev-tab-indicator');
            const updateDevIndicator = () => DevPanel.updateTabIndicator(panel);
            let devJustDragged = false;
            const switchDevTab = (name) => {
                const btn = panel.querySelector('.dev-tab-btn[data-tab="' + name + '"]');
                const curIdx = btn ? Array.from(panel.querySelectorAll('.dev-tab-btn')).indexOf(btn) : 0;
                panel.querySelectorAll('.dev-tab-btn').forEach(b => b.classList.toggle('active', b === btn));
                if (devTabTrack && devTabView) {
                    devTabTrack.style.transform = 'translateX(' + (-curIdx * 100) + '%)';
                    if (name === 'tab-ui') {
                        const activeUiTab = panel.querySelector('.dev-ui-sub-tab.active');
                        if (activeUiTab) switchUiSubTab(activeUiTab.dataset.uiTab);
                    }
                    const content = panel.querySelector('#' + name);
                    if (content) devTabView.style.height = content.offsetHeight + 'px';
                }
                if (name === 'tab-log') DevPanel.refreshLog();
                updateDevIndicator();
            };
            panel.querySelectorAll('.dev-tab-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    if (devJustDragged && e.isTrusted) { devJustDragged = false; return; } // 只吞真实点击，不吞程序化 click()
                    switchDevTab(btn.dataset.tab);
                });
            });
            switchDevTab('tab-prompts');
            const devContentResize = new ResizeObserver(() => {
                if (!panel.classList.contains('open')) return;
                DevPanel.syncUiSubTabs(panel);
                DevPanel.syncActiveTab(panel);
            });
            panel.querySelectorAll('.dev-tab-content').forEach(content => devContentResize.observe(content));
            panel.querySelectorAll('.dev-ui-sub-content').forEach(content => devContentResize.observe(content));

            // ===== dev 滑块拖拽：按住可拖动，越界弹簧跟随，松手落在最近 tab 并执行切换动画 =====
            const devTabsEl = panel.querySelector('.dev-tabs');
            const devBtns = panel.querySelectorAll('.dev-tab-btn');
            const devFollow = utils.createSpringFollower(v => { devIndicator.style.left = v + 'px'; });
            let devDragging = false, devMoved = false, devStartX = 0, devStartLeft = 0;
            devTabsEl.addEventListener('mousedown', (e) => {
                devDragging = true; devMoved = false;
                devStartX = e.clientX;
                devStartLeft = parseFloat(devIndicator.style.left) || devIndicator.offsetLeft || 0;
                devFollow.reset(devStartLeft);
            });
            document.addEventListener('mousemove', (e) => {
                if (!devDragging) return;
                const dx = e.clientX - devStartX;
                if (!devMoved && Math.abs(dx) > 5) {
                    devMoved = true;
                    devIndicator.style.transition = 'none';
                }
                if (devMoved) {
                    const target = devStartLeft + dx;
                    const minL = 0;
                    const maxL = devTabsEl.clientWidth - devIndicator.offsetWidth;
                    devFollow.seek(utils.rubberBand(target, minL, maxL));
                }
            });
            document.addEventListener('mouseup', () => {
                if (!devDragging) return;
                devDragging = false;
                if (!devMoved) return;
                devMoved = false;
                devFollow.stop();
                devIndicator.style.transition = '';
                const indCenter = devIndicator.offsetLeft + devIndicator.offsetWidth / 2;
                let nearest = 0, best = Infinity;
                devBtns.forEach((t, i) => {
                    const cx = t.offsetLeft + t.offsetWidth / 2;
                    const d = Math.abs(cx - indCenter);
                    if (d < best) { best = d; nearest = i; }
                });
                devJustDragged = true;
                setTimeout(() => { devJustDragged = false; }, 200);
                devBtns[nearest].click(); // 触发 dev 切换动画
            });

            panel.querySelector('#refresh-log-btn').addEventListener('click', () => DevPanel.refreshLog());
            // 详细日志开关：即时保存并刷新（无需再点主面板保存配置）
            const logDetailSwitch = panel.querySelector('#log-detail-switch');
            if (logDetailSwitch) {
                logDetailSwitch.addEventListener('change', () => {
                    currentConfig.logDetail = logDetailSwitch.checked;
                    GM_setValue('logDetail', currentConfig.logDetail);
                    const track = logDetailSwitch.nextElementSibling;
                    if (track && track.classList.contains('switch-track')) track.classList.toggle('on', logDetailSwitch.checked);
                    DevPanel.refreshLog();
                    utils.showMessage('日志详细模式已' + (logDetailSwitch.checked ? '开启' : '关闭'), 'info');
                });
            }
            panel.querySelector('#clear-log-btn').addEventListener('click', () => {
                Logger.clear();
                DevPanel.refreshLog();
                utils.showMessage('日志已清空', 'info');
            });
            // 趣味物理开关：同步外观、配置和运行中的特效。
            const applyFunUI = () => {
                document.querySelectorAll('#ai-helper-panel, #dev-panel, #course-tutorial').forEach(p => {
                    p.classList.toggle('fun-jelly-switch', currentConfig.funJellySwitch);
                    if (!currentConfig.funInertia) {
                        p.dataset.__physicsRunning = '';
                        p.classList.remove('squash');
                    }
                    if (!currentConfig.funWaterBall) p.classList.remove('water-ball');
                    if (!currentConfig.funJelly) {
                        p.querySelectorAll('button').forEach(b => b.classList.remove('pressed', 'jelly-pop'));
                    }
                });
                if (!currentConfig.funParticles) document.getElementById('ui-particle-layer')?.replaceChildren();
            };
            [
                ['dev-fun-jelly', 'funJelly'],
                ['dev-fun-jelly-switch', 'funJellySwitch'],
                ['dev-fun-inertia', 'funInertia'],
                ['dev-fun-particles', 'funParticles'],
                ['dev-fun-waterball', 'funWaterBall']
            ].forEach(([id, key]) => {
                const input = panel.querySelector('#' + id);
                input.addEventListener('change', () => {
                    currentConfig[key] = input.checked;
                    GM_setValue(key, input.checked);
                    input.nextElementSibling.classList.toggle('on', input.checked);
                    applyFunUI();
                });
            });
            applyFunUI();
            const depthSlider = panel.querySelector('#dev-depth-strength');
            depthSlider.addEventListener('input', () => {
                currentConfig.depthStrength = Number(depthSlider.value);
                GM_setValue('depthStrength', currentConfig.depthStrength);
                panel.querySelector('#dev-depth-strength-label').textContent = currentConfig.depthStrength + '%';
                document.querySelectorAll('#ai-helper-panel, #dev-panel').forEach(p => utils.resetPanelDepth(p));
            });
            panel.querySelector('#dev-depth-reset').addEventListener('click', () => {
                depthSlider.value = '100';
                depthSlider.dispatchEvent(new Event('input'));
            });
            // 毛玻璃背景模糊：主面板与开发者面板同步
            const devGlassBlurSwitch = panel.querySelector('#dev-glass-blur-switch');
            if (devGlassBlurSwitch) {
                const applyGlassBlur = () => {
                    const mainPanel = document.getElementById('ai-helper-panel');
                    if (mainPanel) {
                        if (!currentConfig.glassBlur) utils.resetPanelDepth(mainPanel);
                        mainPanel.classList.toggle('panel-glass', currentConfig.glassBlur);
                        mainPanel.style.setProperty('--glass-blur', currentConfig.glassBlurAmount + 'px');
                        mainPanel.style.setProperty('--panel-opacity', currentConfig.panelOpacity / 100);
                    }
                    panel.classList.toggle('panel-glass', currentConfig.glassBlur);
                    if (!currentConfig.glassBlur) utils.resetPanelDepth(panel);
                    panel.style.setProperty('--glass-blur', currentConfig.glassBlurAmount + 'px');
                    panel.style.setProperty('--panel-opacity', currentConfig.panelOpacity / 100);
                    AnswerWindow.applyAppearance();
                    CourseTutorial.applyAppearance();
                };
                devGlassBlurSwitch.addEventListener('change', () => {
                    currentConfig.glassBlur = devGlassBlurSwitch.checked;
                    GM_setValue('glassBlur', currentConfig.glassBlur);
                    applyGlassBlur();
                    const track = devGlassBlurSwitch.nextElementSibling;
                    if (track && track.classList.contains('switch-track')) track.classList.toggle('on', devGlassBlurSwitch.checked);
                    utils.showMessage('高级ui已' + (currentConfig.glassBlur ? '开启' : '关闭'), 'info');
                });
                const devGlassBlurAmount = panel.querySelector('#dev-glass-blur-amount');
                const devGlassBlurLabel = panel.querySelector('#dev-glass-blur-label');
                if (devGlassBlurAmount) {
                    devGlassBlurAmount.addEventListener('input', () => {
                        currentConfig.glassBlurAmount = Number(devGlassBlurAmount.value);
                        GM_setValue('glassBlurAmount', currentConfig.glassBlurAmount);
                        if (devGlassBlurLabel) devGlassBlurLabel.textContent = currentConfig.glassBlurAmount + 'px';
                        applyGlassBlur();
                    });
                }
                const devPanelOpacity = panel.querySelector('#dev-panel-opacity');
                const devPanelOpacityLabel = panel.querySelector('#dev-panel-opacity-label');
                if (devPanelOpacity) {
                    devPanelOpacity.addEventListener('input', () => {
                        currentConfig.panelOpacity = Number(devPanelOpacity.value);
                        GM_setValue('panelOpacity', currentConfig.panelOpacity);
                        if (devPanelOpacityLabel) devPanelOpacityLabel.textContent = currentConfig.panelOpacity + '%';
                        applyGlassBlur();
                    });
                }
                applyGlassBlur();
            }
            // Tab 切换动画开关
            const devTabAnimSwitch = panel.querySelector('#dev-tab-anim-switch');
            if (devTabAnimSwitch) {
                devTabAnimSwitch.addEventListener('change', () => {
                    currentConfig.tabAnimEnabled = devTabAnimSwitch.checked;
                    GM_setValue('tabAnimEnabled', currentConfig.tabAnimEnabled);
                    const mainPanel = document.getElementById('ai-helper-panel');
                    if (mainPanel) mainPanel.classList.toggle('tab-anim', currentConfig.tabAnimEnabled);
                    panel.classList.toggle('tab-anim', currentConfig.tabAnimEnabled);
                    CourseTutorial.applyAppearance();
                    const track = devTabAnimSwitch.nextElementSibling;
                    if (track && track.classList.contains('switch-track')) track.classList.toggle('on', devTabAnimSwitch.checked);
                    utils.showMessage('Tab 切换动画已' + (currentConfig.tabAnimEnabled ? '开启' : '关闭'), 'info');
                });
            }
            // Tab 拖拽弹性：模式开关 + 拉伸距离 + 弹簧软硬 K
            const devRubberBand = panel.querySelector('#dev-rubber-band');
            const devRubberLabel = panel.querySelector('#dev-rubber-band-label');
            const devKSlider = panel.querySelector('#dev-k-slider');
            const devKLabel = panel.querySelector('#dev-k-label');
            const devKItem = panel.querySelector('#dev-k-item');
            const devSpringModeSwitch = panel.querySelector('#dev-spring-mode-switch');
            const devSpringModeLabel = panel.querySelector('#dev-spring-mode-label');

            // 刷新 UI：K 滑条显隐/数值/可编辑性，以及模式文案
            const refreshSpringUI = () => {
                const auto = currentConfig.tabSpringMode !== 'manual';
                const K = auto ? utils.springK() : (currentConfig.tabSpringK);
                if (devKItem) devKItem.style.opacity = auto ? '0.4' : '1';
                if (devKSlider) {
                    devKSlider.disabled = auto;
                    devKSlider.value = String(Math.round(K * 100));
                }
                if (devKLabel) devKLabel.textContent = 'K=' + Number(K).toFixed(2);
                if (devSpringModeLabel) devSpringModeLabel.textContent = auto ? '自动（远=慢）' : '独立（可分开调）';
                const track = devSpringModeSwitch && devSpringModeSwitch.nextElementSibling;
                if (track && track.classList.contains('switch-track')) track.classList.toggle('on', !auto);
            };

            if (devSpringModeSwitch) {
                devSpringModeSwitch.addEventListener('change', () => {
                    currentConfig.tabSpringMode = devSpringModeSwitch.checked ? 'manual' : 'auto';
                    GM_setValue('tabSpringMode', currentConfig.tabSpringMode);
                    if (!devSpringModeSwitch.checked) {
                        // 切回自动：同步 K 现值到配置（两模式下持久化一致）
                        const K = utils.springK();
                        currentConfig.tabSpringK = K;
                        GM_setValue('tabSpringK', K);
                    }
                    refreshSpringUI();
                    utils.showMessage('弹性模式：' + (devSpringModeSwitch.checked ? '独立调节（远近/软硬分开）' : '自动联动（拉得远=追得慢）'), 'info');
                });
            }

            if (devRubberBand) {
                devRubberBand.addEventListener('input', () => {
                    currentConfig.tabRubberBand = Math.round(Number(devRubberBand.value) / 10) * 10;
                    GM_setValue('tabRubberBand', currentConfig.tabRubberBand);
                    if (devRubberLabel) devRubberLabel.textContent = currentConfig.tabRubberBand + 'px';
                    // auto 模式下 OVER 改变会联动 K，同步刷新显示
                    if (currentConfig.tabSpringMode !== 'manual') {
                        currentConfig.tabSpringK = utils.springK();
                        GM_setValue('tabSpringK', currentConfig.tabSpringK);
                        if (devKSlider) devKSlider.value = String(Math.round(currentConfig.tabSpringK * 100));
                        if (devKLabel) devKLabel.textContent = 'K=' + currentConfig.tabSpringK.toFixed(2);
                    }
                });
            }

            if (devKSlider) {
                devKSlider.addEventListener('input', () => {
                    if (devKSlider.disabled) return; // auto 模式禁手动
                    currentConfig.tabSpringK = Math.round(Number(devKSlider.value)) / 100;
                    GM_setValue('tabSpringK', currentConfig.tabSpringK);
                    if (devKLabel) devKLabel.textContent = 'K=' + currentConfig.tabSpringK.toFixed(2);
                });
            }

            refreshSpringUI();
            // 保存提示词（保存按钮与恢复默认共用：恢复默认 = 清空后立即保存生效）
            const savePrompts = () => {
                let p1 = (document.getElementById('custom-prompt') || {}).value.trim();
                let p2 = (document.getElementById('custom-user-prompt') || {}).value.trim();
                // 超限截断（防单次 AI 消耗暴涨）
                if (p1.length > PROMPT_MAX_LEN) {
                    p1 = p1.slice(0, PROMPT_MAX_LEN);
                    utils.showMessage('自定义 System 提示词超长，已截断至 ' + PROMPT_MAX_LEN + ' 字', 'warning');
                }
                if (p2.length > PROMPT_MAX_LEN) {
                    p2 = p2.slice(0, PROMPT_MAX_LEN);
                    utils.showMessage('自定义 User 提示词超长，已截断至 ' + PROMPT_MAX_LEN + ' 字', 'warning');
                }
                currentConfig.customPrompt = p1;
                currentConfig.customUserPrompt = p2;
                GM_setValue('customPrompt', currentConfig.customPrompt);
                GM_setValue('customUserPrompt', currentConfig.customUserPrompt);
                DevPanel.updatePromptPreview();
                utils.showMessage('提示词已保存并生效', 'success');
                Logger.milestone('自定义提示词已保存(System/User)');
            };
            panel.querySelector('#save-prompts-btn').addEventListener('click', savePrompts);

            // 恢复默认：清空两个输入框后立即执行一次保存，让默认提示词当场生效
            panel.querySelector('#reset-prompts-btn').addEventListener('click', () => {
                panel.querySelector('#custom-prompt').value = '';
                panel.querySelector('#custom-user-prompt').value = '';
                savePrompts();
                utils.showMessage('已恢复默认提示词并生效', 'success');
            });

            // 测试连接：用当前生效提示词实际调用AI，展示完整prompt与AI回复
            panel.querySelector('#test-prompt-btn').addEventListener('click', async () => {
                const resultEl = document.getElementById('test-prompt-result');
                if (!resultEl) return;
                // 优先取当前答题弹窗的真实题目，否则用示例题
                let question = '实验室发生火灾时应立即用水扑救。';
                let options = ['正确', '错误'];
                let qtype = 'judgment';
                const popup = document.querySelector('.ant-modal-wrap');
                if (popup) {
                    const info = ExamProcessor.isExamModal(popup) ? ExamProcessor.extractExamQuestion(popup) : QuestionProcessor.extractQuestionInfo(popup);
                    if (info && info.type && info.text) {
                        question = info.text;
                        options = info.options.map(o => o.text);
                        qtype = info.type;
                    }
                }
                utils.showMessage('正在调用AI测试...', 'info');
                const r = await DeepSeekService.testPrompt(question, options, qtype);
                if (!r) return;
                const customStatus = (currentConfig.customPrompt && currentConfig.customPrompt.trim())
                    ? `<span style="color:#52c41a;font-weight:bold;">已启用</span>`
                    : `<span style="color:#999;">默认</span>`;
                resultEl.style.display = 'block';
                resultEl.innerHTML = `
                    <div style="margin-bottom:3px;">自定义提示词：${customStatus} ｜ 题型：${qtype} ${popup ? '' : '（示例题，无答题弹窗）'}</div>
                    <div class="section-title">System 提示词（角色/格式约束）</div>
                    <textarea id="test-system-prompt" readonly style="height:70px;"></textarea>
                    <div class="section-title">User 提示词（题目）</div>
                    <textarea id="test-user-prompt" readonly style="height:140px;"></textarea>
                    <div class="section-title">AI 原始回复</div>
                    <textarea id="test-ai-reply" readonly style="height:70px;"></textarea>
                `;
                resultEl.querySelector('#test-system-prompt').value = r.systemPrompt;
                resultEl.querySelector('#test-user-prompt').value = r.userPrompt;
                resultEl.querySelector('#test-ai-reply').value = r.raw + (r.status === 'ok' ? '' : '\n\n[请求异常: ' + r.status + ']');
                // 失败时右上角 toast 提示（本地余额仍有值 + 上游类错误 → 明确"联系开发者"文案）
                if (r.status !== 'ok') {
                    const toastMsg = (AuthService.isUpstreamFailure(r.status) && AuthService.hasBalance())
                        ? '上游算力用尽，请联系开发者'
                        : ('提示词测试失败：' + (r.raw || r.status));
                    utils.showMessage(toastMsg, 'error');
                }
                Logger.milestone(`提示词测试完成: ${qtype}（${popup ? '真实题目' : '示例题'}）`);
            });

            // 定期自动刷新日志
            setInterval(() => {
                if (panel.classList.contains('open')) DevPanel.refreshLog();
            }, 3000);
        },

        refreshLog: function() {
            const logView = document.getElementById('log-view');
            if (logView) { logView.value = Logger.getText(); logView.scrollTop = logView.scrollHeight; }
        },

        // 更新"当前生效提示词"预览（双结构：System + User）
        updatePromptPreview: function() {
            const statusEl = document.getElementById('prompt-status');
            const previewEl = document.getElementById('prompt-preview');
            if (!statusEl || !previewEl) return;
            const hasCustom = !!(currentConfig.customPrompt && currentConfig.customPrompt.trim());
            // 状态区：自定义提示词 + 错题答案 两个维度
            const customText = hasCustom
                ? `<span style="color:#52c41a;font-weight:bold;">自定义提示词已启用</span>`
                : `<span style="color:#999;">默认提示词（未自定义）</span>`;
            statusEl.innerHTML = `状态：${customText}`;
            // 双结构预览：System（你的要求/格式约束）+ User（错题参考 + 题目）
            const system = DeepSeekService.buildSystemPrompt('single');
            const user = DeepSeekService.buildUserPrompt('（示例题目）', ['A选项', 'B选项', 'C选项', 'D选项'], 'single');
            previewEl.value = '【System 提示词 — 你的要求/格式约束】\n' + system
                + '\n\n【User 提示词 — 错题参考 + 题目】\n' + user;
        }
    };

    // ============================ 视频题 API + AI 模式 ============================
    // 课程接口只负责取题和提交；答案决策仍由授权服务后的 AI 完成。

    // ---- 已答账本（1.2.2 同步）----
    // 记录「提交成功」的题号，按 graphId 分桶落盘；下次进同一节默认跳过，不再重复 POST。
    // 与「只重做错题」互斥：错题模式的目的是覆盖旧答案，所以那条路不看账本。
    const AnsweredStore = {
        KEY: 'videoAnsweredDone',
        data: null,
        load: function() {
            if (this.data) return this.data;
            try { this.data = JSON.parse(GM_getValue(this.KEY, '{}')) || {}; } catch (e) { this.data = {}; }
            if (!this.data || typeof this.data !== 'object') this.data = {};
            return this.data;
        },
        save: function() { try { GM_setValue(this.KEY, JSON.stringify(this.data || {})); } catch (e) {} },
        bucket: function() {
            const gid = String(VideoApiAnswer.graphId || '');
            const all = this.load();
            if (!all[gid]) all[gid] = {};
            return all[gid];
        },
        has: function(id) { return !!this.bucket()[String(id)]; },
        add: function(id) { this.bucket()[String(id)] = Date.now(); this.save(); },
        count: function() { return Object.keys(this.bucket()).length; },
        clear: function() {
            this.load();
            this.data[String(VideoApiAnswer.graphId || '')] = {};
            this.save();
        }
    };

    const VideoApiAnswer = {
        token: '', courseId: '', graphId: '', hookInstalled: false,
        submitted: new Set(), modalKillerInstalled: false,
        reviewCourseId: '', reviewSwitchAfterAnswer: false,
        available: function() {
            // 【3.1.1】自动答题/手动作答开关已删（恒开/恒删）：可用性只看答题模式
            return currentConfig.videoAnswerMode === 'api-ai';
        },
        // 仅用于关闭平台「视频习题」弹窗；不再据此启动本节答题。
        enabled: function() {
            return this.available();
        },
        clearReviewCourse: function() {
            this.reviewCourseId = '';
            this.reviewSwitchAfterAnswer = false;
        },
        startReviewCourse: function(switchAfterAnswer) {
            this.readContext();
            const courseId = String(this.courseId || '');
            if (!courseId) {
                Logger.add('error', '复习模式后台答题无法获取课程 ID');
                return;
            }
            const changed = this.reviewCourseId !== courseId;
            this.reviewCourseId = courseId;
            this.reviewSwitchAfterAnswer = !!switchAfterAnswer;
            if (changed) this.submitted.clear();
            // 复习模式只负责按平台状态检测/切课；本节答题已删除，不再从这里启动。
        },
        captureCourse: function(url) {
            if (typeof url !== 'string' || !url.includes('/jcedutec/courseSource/')) return;
            const match = url.match(/[?&]id=(\d+)/);
            if (!match || !match[1] || match[1] === String(this.courseId)) return;
            this.courseId = match[1];
            this.submitted.clear();
            // 只更新当前节上下文；不再设置 600ms 定时器触发本节答题。
        },
        hookPageRequests: function() {
            if (this.hookInstalled) return;
            this.hookInstalled = true;
            const self = this;
            const origOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = function(method, url) {
                try { this.__videoApiUrl = url; } catch (e) {}
                return origOpen.apply(this, arguments);
            };
            const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
            XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
                try {
                    if (String(name).toLowerCase() === 'x-access-token' && value && !self.token) self.token = String(value);
                    if (this.__videoApiUrl) self.captureCourse(this.__videoApiUrl);
                } catch (e) {}
                return origSetHeader.apply(this, arguments);
            };
            const origFetch = window.fetch;
            if (typeof origFetch === 'function') {
                window.fetch = function(input, init) {
                    try {
                        const url = typeof input === 'string' ? input : (input && input.url) || '';
                        const headers = init && init.headers;
                        const value = headers && typeof headers.get === 'function'
                            ? headers.get('x-access-token')
                            : headers && (headers['x-access-token'] || headers['X-Access-Token']);
                        if (value && !self.token) self.token = String(value);
                        self.captureCourse(url);
                    } catch (e) {}
                    return origFetch.apply(this, arguments);
                };
            }
        },
        // 【3.4.3】取页面真实 URL。沙箱里 location 不一定是页面 location，
        // 实测 ScriptCat 下直接读 location.href 取不到 graphId，导致「未取到 graphId」
        // 而 URL 里明明带着。三级探测，任意一级拿到带 graphId 的就用。
        pageHref: function() {
            const cands = [];
            try { if (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.location) cands.push(String(unsafeWindow.location.href || '')); } catch (e) {}
            try { if (document && document.location) cands.push(String(document.location.href || '')); } catch (e) {}
            try { if (typeof location !== 'undefined' && location) cands.push(String(location.href || '')); } catch (e) {}
            for (let i = 0; i < cands.length; i++) {
                if (cands[i] && cands[i].indexOf('graphId=') >= 0) return cands[i];
            }
            for (let i = 0; i < cands.length; i++) { if (cands[i]) return cands[i]; }
            return '';
        },
        readContext: function() {
            try {
                const href = this.pageHref();
                let params = null;
                try { params = new URL(href).searchParams; } catch (e) { params = null; }
                const qid = params ? (params.get('id') || '') : '';
                if (qid && !this.courseId) this.courseId = qid;
                // graphId 只在学习页 URL 里；错题采集在 myCourse 页（URL 不带 graphId），
                // 所以学习页读到就缓存，采集页拿出来用 —— 否则上传题库没 graph_id 分不了库。
                let gid = params ? (params.get('graphId') || '') : '';
                // URL 解析失败时的兜底：直接从 href 文本里抠
                if (!gid && href) {
                    const m = href.match(/[?&]graphId=(\d+)/);
                    if (m) gid = m[1];
                }
                if (gid) {
                    this.graphId = gid;
                    try { GM_setValue('graphIdCache', gid); } catch (e) {}
                } else if (!this.graphId) {
                    try { this.graphId = GM_getValue('graphIdCache', ''); } catch (e) {}
                }
                // 诊断：只在没取到时记一条，附带实际读到的 href，避免下次又靠猜
                if (!this.graphId && !this._ctxWarned) {
                    this._ctxWarned = true;
                    try { Logger.add('error', '未取到 graphId，实际读到的 URL：' + String(href).slice(0, 100)); } catch (e) {}
                }
                if (!this.token) {
                    const raw = localStorage.getItem('pro__Access-Token');
                    if (raw) {
                        try { this.token = String(JSON.parse(raw).value || raw); }
                        catch (e) { this.token = raw; }
                    }
                }
            } catch (e) {}
        },
        // 【多校适配 3.4.2 / 3.4.3】平台接口基址。
        // 不同学校的部署可能把后端拆到独立端口（华北电力 ncepu：页面在 8802，
        // 接口在 8800/jeecg-boot），前端会把绝对地址写进运行时配置 _CONFIG.domianURL。
        //
        // ⚠️ 3.4.2 线上版只读 window._CONFIG —— 在 ScriptCat 的隔离沙箱里读不到，
        //    导致 platformBase() 恒返回空串、继续走相对路径、打到 8802 命中 SPA 回落，
        //    现象是「每节都抓空」且界面无报错。
        //
        // 3.4.3 改成三级探测，逐级回落，任意一级命中即用：
        //   ① unsafeWindow._CONFIG —— 油猴里页面的真 window
        //   ② window._CONFIG       —— 非沙箱环境（node/单文件直跑）
        //   ③ performance 资源表    —— 从页面自己已发出的请求里反推后端 origin。
        //      依据：前端启动必调 /jeecg-boot/sys/permission/getUserPermissionByToken，
        //      若该请求落在别的端口/域名上，那就是真后端。这一路不依赖任何沙箱特权。
        //   ④ 同源相对路径（返回空串）—— 老站行为，完全不变。
        platformBaseCache: null,
        platformWindow: function() {
            try {
                if (typeof unsafeWindow !== 'undefined' && unsafeWindow) return unsafeWindow;
            } catch (e) { /* 非油猴环境没有 unsafeWindow */ }
            return window;
        },
        // ①②：从运行时配置读
        platformBaseFromConfig: function() {
            try {
                const w = this.platformWindow();
                const cfg = w && w._CONFIG;
                const domianURL = cfg && String(cfg.domianURL || '');
                if (/^https?:\/\//i.test(domianURL)) return domianURL.replace(/\/+$/, '');
            } catch (e) { /* 读不到继续往下试 */ }
            return '';
        },
        // ③：从 performance 资源表反推（不依赖沙箱特权）
        platformBaseFromPerf: function() {
            try {
                if (typeof performance === 'undefined' || !performance.getEntriesByType) return '';
                const here = String(location.origin || '');
                const entries = performance.getEntriesByType('resource') || [];
                for (let i = 0; i < entries.length; i++) {
                    const raw = String(entries[i] && entries[i].name || '');
                    const at = raw.indexOf('/jeecg-boot/');
                    if (at < 0) continue;
                    const origin = raw.slice(0, at);
                    if (!/^https?:\/\//i.test(origin)) continue;
                    if (origin === here) continue;          // 同源说明页面前端确实代理了 API
                    return origin + '/jeecg-boot';
                }
            } catch (e) { /* 读不到就回落 */ }
            return '';
        },
        platformBase: function() {
            // 缓存：一次会话里基址不会变，避免每节抓题都扫一遍资源表
            if (this.platformBaseCache !== null) return this.platformBaseCache;
            let base = '';
            try { base = this.platformBaseFromConfig(); } catch (e) {}
            if (!base) { try { base = this.platformBaseFromPerf(); } catch (e) {} }
            if (base) {
                this.platformBaseCache = base;
                try {
                    Logger.add('info', '平台接口基址：' + base,
                        '来源 ' + (this.platformBaseFromConfig() ? '_CONFIG' : 'performance 资源表'));
                } catch (e) {}
            }
            return base;
        },
        api: async function(method, path, body) {
            const headers = this.token ? { 'x-access-token': this.token } : {};
            // 平台自报基址 = 绝对地址 + /jeecg-boot（不含 /api 段），所以要连 /api 一起剥掉
            const base = this.platformBase();
            const realPath = base && path.indexOf('/api/jeecg-boot') === 0
                ? base + path.slice('/api/jeecg-boot'.length)
                : path;
            // 诊断：基址为空时说明走的是同源相对路径。老站这是正确的；
            // 若页面 _CONFIG 或资源表给出了别的 origin 却没识别到，这里会暴露出来。
            if (!base && !this._baseWarned) {
                this._baseWarned = true;
                try {
                    Logger.add('info', '未探测到独立后端基址，按同源相对路径请求',
                        '页面 origin=' + location.origin);
                } catch (e) {}
            }
            const url = method === 'GET' ? realPath + (path.includes('?') ? '&' : '?') + '_t=' + Date.now() : realPath;
            const init = { method, headers };
            if (body) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
            const response = await fetch(url, init);
            const text = await response.text();
            try {
                return JSON.parse(text);
            } catch (e) {
                // 拿到非 JSON 基本只有一种原因：地址打错，命中了前端 SPA 的 index.html 回落。
                // 这种失败原本会被 json().catch(()=>{}) 静默吞成空对象，现象是「每节都抓空」，
                // 极难排查（多校适配踩过一次），所以这里显式记一条错，方便一眼看出是基址问题。
                Logger.add('error', '平台接口返回非 JSON：' + realPath.slice(0, 70),
                    'HTTP ' + response.status + ' ｜ ' + text.slice(0, 60).replace(/\s+/g, ' '));
                return {};
            }
        },
        fetchQuestions: function(courseId, graphId) {
            return this.api('GET', '/api/jeecg-boot/jcedutec/courseSource/queryCourseQuestionRelaByMainId?id=' + encodeURIComponent(courseId) + '&graphId=' + encodeURIComponent(graphId))
                .then(data => Array.isArray(data.result) ? data.result : []);
        },
        normalizeQuestion: function(q) {
            const options = ['a', 'b', 'c', 'd'].map((key, index) => ({
                letter: String.fromCharCode(65 + index),
                text: String(q['option' + key] || '').replace(/\s+/g, ' ').trim()
            })).filter(option => option.text);
            const kind = String(q.kind);
            return {
                raw: q,
                text: String(q.stem || q.question || '').replace(/\s+/g, ' ').trim(),
                type: kind === '1' ? 'judgment' : kind === '3' ? 'multiple' : 'single',
                options
            };
        },
        answerToLetters: function(info, answers) {
            if (!Array.isArray(answers) || !answers.length) return [];
            const letters = [];
            for (const raw of answers) {
                const answer = String(raw || '').trim();
                const direct = answer.toUpperCase().replace(/[：:。．、，,\s]/g, '').match(/^[A-D]$/);
                if (direct) { letters.push(direct[0]); continue; }
                if (info.type === 'judgment' && /正确|错误|对|错/.test(answer)) {
                    const positive = /正确|对/.test(answer);
                    const option = info.options.find(item => positive ? /正确|对/.test(item.text) : /错误|错/.test(item.text));
                    if (option) letters.push(option.letter);
                    continue;
                }
                let best = null, bestScore = 0;
                for (const option of info.options) {
                    const score = utils.similarity(option.text, answer);
                    if (score > bestScore) { best = option; bestScore = score; }
                }
                if (best && bestScore >= currentConfig.matchRate) letters.push(best.letter);
            }
            return [...new Set(letters)];
        },
        // 复习模式：优先用本地错题库直出答案，未命中才回落 AI
        // reviewData 结构：{ 章节名: { 题目: JSON.stringify({a:答案文本[], l:字母串, o:选项文本[], k:题型}) } }
        // 2.x 老格式是 { 章节名: { 题目: JSON.stringify([答案文本...]) } }，由 ReviewCollector.parseEntry 兼容
        lookupLocalAnswer: function(questionText, minScore) {
            const need = Number(minScore) > 0 ? Number(minScore) : LOCAL_ANSWER_MATCH_THRESHOLD;
            try {
                // 复用题库解析缓存：reviewData 原始字符串不变则跳过 JSON.parse
                const raw = currentConfig.reviewData || '{}';
                let all;
                if (raw === _reviewDataCacheKey) {
                    all = _reviewDataCache;
                } else {
                    all = JSON.parse(raw);
                    _reviewDataCacheKey = raw;
                    _reviewDataCache = all;
                }
                // 题干与题库 key 统一归一：剥题型前缀 + 折叠空白 + 全角标点转半角。
                // 剥前缀是为了兼容历史脏键：早期采集把 `(判断题) xxx` 整串当了 key，
                // 而平台下发和现在采集的都是裸题干，不剥就永远匹配不上（长度差还会被严格模式拒掉）。
                const normalize = (s) => {
                    if (!s) return '';
                    return String(s)
                        .replace(TYPE_PREFIX_RE, '')
                        .replace(/\s+/g, ' ')
                        .replace(/[（）：，。；、！？《》【】]/g, (m) => ({
                            '（': '(', '）': ')', '：': ':', '，': ',', '。': '.', '；': ';',
                            '、': ',', '！': '!', '？': '?', '《': '<', '》': '>', '【': '[', '】': ']'
                        }[m]))
                        .trim();
                };
                const q = normalize(questionText);
                if (!q) return null;
                let best = null, bestScore = 0;
                for (const [chapter, qs] of Object.entries(all)) {
                    if (!qs || typeof qs !== 'object') continue;
                    for (const [key, val] of Object.entries(qs)) {
                        const keyNorm = normalize(key);
                        if (!keyNorm) continue;
                        let score = utils.similarity(keyNorm, q);
                        // 分数来自「包含」而非精确相等时（similarity 对包含返回 0.9），
                        // 短题干被长题干包含会误命中：严格模式（只重做错题）要求长度比 ≥0.9，
                        // 否则一道"特种设备"的题会被"消防安全里的特种设备"错配。
                        if (score >= 0.9 && keyNorm !== q) {
                            const ratio = Math.min(keyNorm.length, q.length) / Math.max(keyNorm.length, q.length);
                            if (ratio < (need >= 0.95 ? 0.9 : 0.75)) continue;
                        }
                        if (score > bestScore) { bestScore = score; best = val; }
                    }
                }
                if (best && bestScore >= need) {
                    // reviewData 有新旧两种存法：2.x 是裸文本数组，3.0 是 {a,l,o,k}。
                    // 这里统一返回答案文本数组，调用方（answerToLetters）不用关心版本。
                    let v = best;
                    try { v = JSON.parse(best); } catch (e) { return [String(best)]; }
                    if (Array.isArray(v)) return v;
                    if (v && Array.isArray(v.a)) return v.a;
                    return null;
                }
            } catch (e) {}
            return null;
        },
        submit: function(q, letters, courseId, graphId) {
            const option = String(q.kind) === '3' ? letters : letters[0] || '';
            return this.api('POST', '/api/jeecg-boot/jcedutec/courseSource/submitAnswer', { questionId: q.id, id: courseId, graphId, option });
        },
        closeVideoModal: function() {
            const modal = [...document.querySelectorAll('.ant-modal-wrap')].find(item =>
                item.textContent && item.textContent.includes('视频习题') && item.getClientRects().length > 0
            );
            if (!modal) return;
            const close = modal.querySelector('.ant-modal-close');
            if (close) close.click(); else modal.remove();
            setTimeout(() => { const video = document.querySelector('video'); if (video && video.paused) video.play().catch(() => {}); }, 100);
        },
        startModalKiller: function() {
            if (this.modalKillerInstalled) return;
            this.modalKillerInstalled = true;
            // 【2026-11-06 浏览器卡死教训】这个 observer 盯的是整个 body 的 subtree，任何 DOM 改动都会触发；
            // 而答题面板的日志/进度条是高频更新（每题、每 180ms）—— 不节流就形成
            // 「改 DOM → observer 全 DOM 扫描 → 又改 DOM」的反馈回路，主线程直接被堵死。
            // ⇒ 300ms 节流：既足够秒关平台弹窗，也不会被自己的面板更新拖死。
            let lastRun = 0;
            const tryClose = () => {
                const now = Date.now();
                if (now - lastRun < 300) return;
                lastRun = now;
                if (this.enabled()) this.closeVideoModal();
            };
            new MutationObserver(tryClose).observe(document.body, { childList: true, subtree: true });
            setInterval(tryClose, 800);
        },
        // 仅「手动作答模式」使用：已随 3.1.1 开关精简整体删除；自动答题只走 FullCourseRunner。
        boot: function() {
            if (!this.available()) return;
            this.hookPageRequests();
            this.readContext();
            this.startModalKiller();
            // 自动答题由 FullCourseRunner 在 startEngine 启动；这里不再触发本节 run。
        },
    };

    // ============================ 答题窗口（接管式，3.0 第 5 步） ============================
    // 平台「视频习题」弹窗一出现就被 VideoApiAnswer.startModalKiller 关掉，本窗口是唯一入口。
    // 数据来自题单接口，不读弹窗 DOM —— 弹窗关着照样显示、照样提交。
    // 层级：启动门遮罩 > 本窗口(999980) > 平台弹窗(.ant-modal ~1000)。
    const AnswerWindow = {
        _el: null,
        _data: null,                        // 当前题：{index,total,type,stem,options,picked,source,result,raw}
        _line: { now: '待命', last: '' },   // 底部运行状态：当前动作 + 上一动作结果

        isOn: function() { return currentConfig.answerWindowOn; },
        setOn: function(v) {
            currentConfig.answerWindowOn = !!v;
            GM_setValue('answerWindowOn', currentConfig.answerWindowOn);
            const input = document.getElementById('answer-window-switch');
            if (input) {
                input.checked = this.isOn();
                if (input.nextElementSibling) input.nextElementSibling.classList.toggle('on', this.isOn());
            }
            if (this.isOn()) this.show(); else this.hide();
        },

        ensure: function() {
            if (this._el && document.body.contains(this._el)) return this._el;
            // 样式带版本标记：旧版（无 .aw-bars）已存在就替换掉，否则新结构会沿用旧 CSS 走形
            const oldStyle = document.getElementById('ls3-aw-style');
            if (oldStyle && oldStyle.textContent.indexOf('aw-light-v2') >= 0) {
                /* 已是新版样式，不动 */
            } else {
                if (oldStyle) oldStyle.remove();
                const staleWin = document.getElementById('ls3-answer-window');
                if (staleWin) staleWin.remove();
                const style = document.createElement('style');
                style.id = 'ls3-aw-style';
                style.textContent = `
#ls3-answer-window{position:fixed;right:18px;bottom:18px;width:396px;max-height:76vh;z-index:999980;
  display:none;flex-direction:column;overflow:hidden;background:rgba(17,20,30,.96);color:#e8ecf5;
  border:1px solid rgba(255,255,255,.13);border-radius:14px;box-shadow:0 18px 48px rgba(0,0,0,.5);
  font:12px/1.55 -apple-system,"Segoe UI",system-ui,sans-serif;backdrop-filter:blur(10px);}
#ls3-answer-window.on{display:flex}
#ls3-answer-window .aw-head{display:flex;align-items:center;gap:8px;padding:9px 12px;
  border-bottom:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.03);}
#ls3-answer-window .aw-title{font-weight:600;font-size:12.5px;letter-spacing:.3px;}
#ls3-answer-window .aw-count{margin-left:auto;font-size:11px;opacity:.75;font-variant-numeric:tabular-nums;}
#ls3-answer-window .aw-close{cursor:pointer;opacity:.5;font-size:15px;line-height:1;padding:0 2px;margin-left:8px;}
#ls3-answer-window .aw-close:hover{opacity:1}

/* ---- 三进度条：抓题 / 答题 / 提交（左绿成功、右红失败、中间灰未做） ---- */
#ls3-answer-window .aw-bars{padding:10px 12px 9px;display:flex;flex-direction:column;gap:9px;
  border-bottom:1px solid rgba(255,255,255,.08);}
#ls3-answer-window .aw-bar-top{display:flex;align-items:baseline;gap:6px;margin-bottom:4px;}
#ls3-answer-window .aw-bar-name{font-size:11.5px;color:#c6d0e2;letter-spacing:.6px;}
#ls3-answer-window .aw-bar-num{margin-left:auto;font-size:11px;color:#8b97ad;font-variant-numeric:tabular-nums;}
/* 进度条移植自习题集 1.2.2：左绿（成功）/ 右红（失败）/ 中间灰（还没做），悬停看说明 */
#ls3-answer-window .aw-track{position:relative;height:16px;border-radius:7px;overflow:hidden;
  background:rgba(255,255,255,.085);border:1px solid rgba(255,255,255,.07);cursor:help;}
#ls3-answer-window .aw-track>i{position:absolute;top:0;bottom:0;width:0;transition:width .22s ease;}
#ls3-answer-window .aw-track>i.aw-ok{left:0;background:linear-gradient(180deg,#52c98a,#3fbf74);}
#ls3-answer-window .aw-track>i.aw-bad{right:0;background:linear-gradient(180deg,#f2726f,#e5484d);}
#ls3-answer-window .aw-track>b.aw-txt{position:absolute;inset:0;display:flex;align-items:center;
  justify-content:center;font-size:10px;font-weight:400;color:#dbe3f2;letter-spacing:.2px;
  font-variant-numeric:tabular-nums;pointer-events:none;text-shadow:0 1px 2px rgba(0,0,0,.55);}
#ls3-answer-window .aw-bar-sub{margin-top:3px;font-size:10.5px;color:#6f7b92;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
#ls3-answer-window .aw-bar-sub.done{color:#5fd6a3;}
/* 中间的「答题」条用蓝色填充区分：它统计的是「已取到答案的题」，不是提交成功 */
#ls3-answer-window .aw-bar.answer .aw-bar-name{color:#93c2ff;}
#ls3-answer-window #aw-bar-answer .aw-track>i.aw-ok{background:linear-gradient(180deg,#5fa8ff,#3f8ff5);}
#ls3-answer-window #aw-bar-answer .aw-track>i.aw-ai{background:linear-gradient(180deg,#b592fa,#8754da);}

/* ---- 题面区（3.1.1：手动作答已删，题面只作展示，不再可交互） ---- */
#ls3-answer-window .aw-q{padding:9px 12px;border-bottom:1px solid rgba(255,255,255,.08);
  max-height:36vh;overflow-y:auto;flex:none;}
#ls3-answer-window .aw-meta{display:flex;gap:6px;align-items:center;margin-bottom:6px;}
#ls3-answer-window .aw-type{font-size:11px;padding:1px 7px;border-radius:999px;
  background:rgba(90,150,255,.18);color:#8fb6ff;border:1px solid rgba(90,150,255,.3);}
#ls3-answer-window .aw-src{font-size:11px;padding:1px 7px;border-radius:999px;
  background:rgba(255,255,255,.07);color:#b9c3d6;border:1px solid rgba(255,255,255,.14);}
#ls3-answer-window .aw-src[data-src="题库"]{background:rgba(60,200,140,.16);color:#5fd6a3;border-color:rgba(60,200,140,.3);}
#ls3-answer-window .aw-src[data-src="AI"]{background:rgba(190,120,255,.16);color:#c69bff;border-color:rgba(190,120,255,.3);}
#ls3-answer-window .aw-src[data-src="批量"]{background:rgba(90,150,255,.16);color:#9dbcff;border-color:rgba(90,150,255,.3);}
#ls3-answer-window .aw-stem{font-size:12.5px;line-height:1.6;color:#f2f5fb;word-break:break-word;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}
#ls3-answer-window .aw-opts{display:flex;flex-direction:column;gap:6px;margin-top:8px;}
#ls3-answer-window .aw-opt{text-align:left;padding:7px 10px;border-radius:9px;cursor:default;
  background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);color:#dbe3f0;
  font:inherit;line-height:1.5;transition:background .12s,border-color .12s;}
#ls3-answer-window .aw-opt.picked{background:rgba(60,130,255,.22);border-color:rgba(80,150,255,.6);color:#dbe9ff;}

/* ---- 日志文本框（等宽、内凹、可选中复制、自动滚底） ---- */
#ls3-answer-window .aw-logwrap{padding:8px 12px 10px;flex:1;min-height:0;display:flex;flex-direction:column;}
#ls3-answer-window .aw-logtitle{display:flex;align-items:center;font-size:10.5px;color:#616d85;margin-bottom:4px;}
#ls3-answer-window .aw-logtitle .aw-logauto{margin-left:auto;cursor:pointer;color:#93a0b8;padding:1px 7px;
  border:1px solid rgba(255,255,255,.14);border-radius:999px;background:rgba(255,255,255,.04);}
#ls3-answer-window .aw-logtitle .aw-logauto:hover{color:#fff;border-color:rgba(255,255,255,.3);}
#ls3-answer-window .aw-log{flex:1;min-height:134px;max-height:210px;overflow-y:auto;padding:7px 9px;
  border-radius:8px;background:rgba(0,0,0,.34);border:1px solid rgba(255,255,255,.08);
  font:11px/1.5 ui-monospace,Consolas,"Cascadia Mono",Menlo,monospace;color:#a9b4c9;
  white-space:pre-wrap;word-break:break-word;user-select:text;cursor:text;}
#ls3-answer-window .aw-log:empty::before{content:"等待日志…";color:#48526b;}
#ls3-answer-window .aw-log .lg-t{color:#4f5a73;}
#ls3-answer-window .aw-log .lg-ok{color:#5fd6a3;}
#ls3-answer-window .aw-log .lg-err{color:#ff8f8f;}
#ls3-answer-window .aw-log .lg-ai{color:#c69bff;}
#ls3-answer-window .aw-log .lg-ms{color:#8fb6ff;}
#ls3-answer-window .aw-foot{padding:6px 12px;border-top:1px solid rgba(255,255,255,.08);
  background:rgba(255,255,255,.025);font-size:11px;line-height:1.45;flex:none;}
#ls3-answer-window .aw-now{color:#a9b8d4;}
#ls3-answer-window .aw-last{color:#6d7893;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}`;
                style.textContent += `
/* 统一面板外观，日志仍保留深色高对比区。 */
#ls3-answer-window{background:rgba(255,255,255,var(--panel-opacity,1));color:#303846;border-radius:22px;border:1px solid rgba(170,190,215,.45);box-shadow:0 14px 42px rgba(25,65,115,.2);backdrop-filter:none;}
#ls3-answer-window.open{display:flex;}
#ls3-answer-window.panel-glass{background:rgba(230,240,255,calc(var(--panel-opacity,1)*.8));backdrop-filter:blur(var(--glass-blur,28px));}
#ls3-answer-window .aw-head,#ls3-answer-window .aw-q,#ls3-answer-window .aw-foot{border-color:rgba(100,130,170,.16);}
#ls3-answer-window .aw-title,#ls3-answer-window .aw-stem{color:#303846;}
#ls3-answer-window .aw-bar-name,#ls3-answer-window .aw-count,#ls3-answer-window .aw-last{color:#62738c;}
#ls3-answer-window .aw-bar-sub{color:#536681;}
#ls3-answer-window .aw-close{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:10px;background:rgba(24,144,255,.12);color:#1890ff;opacity:1;}
#ls3-answer-window.dev-morphing{padding:0!important;overflow:hidden;pointer-events:none;}
#ls3-answer-window .dev-morph-content{flex:none;box-sizing:border-box;}
#ls3-answer-window .dev-morph-icon{position:absolute;inset:0;display:grid;place-items:center;color:#1890ff;pointer-events:none;}
/* aw-light-v2：浅色壳、深色日志，所有弱对比组件显式配色。 */
#ls3-answer-window{max-width:calc(100vw - 16px);cursor:grab;}
#ls3-answer-window.dragging{cursor:grabbing;user-select:none;}
#ls3-answer-window .aw-head{background:rgba(255,255,255,.5);}
#ls3-answer-window .aw-title,#ls3-answer-window .aw-stem,#ls3-answer-window .aw-now{color:#24364d;}
#ls3-answer-window .aw-count{opacity:1;}
#ls3-answer-window .aw-bars,#ls3-answer-window .aw-q{border-color:#cbd7e6;}
#ls3-answer-window .aw-bar-top,#ls3-answer-window .aw-bar-name,#ls3-answer-window .aw-logtitle{color:#425774;}
#ls3-answer-window .aw-bar.answer .aw-bar-name{color:#285b9b;}
#ls3-answer-window .aw-bar-name span:first-child{color:#2464a8!important;}
#ls3-answer-window .aw-bar-name span:last-child{color:#7847ad!important;}
#ls3-answer-window .aw-bar-sub.done{color:#176b46;}
#ls3-answer-window .aw-track{background:#dce5f0;border:1px solid #b9c9dc;}
#ls3-answer-window .aw-track>b.aw-txt{color:#182c46;text-shadow:0 1px 1px rgba(255,255,255,.75);font-weight:600;}
#ls3-answer-window .aw-type{background:#dceaff;border-color:#a8c5ef;color:#22578f;}
#ls3-answer-window .aw-src{background:#e7edf5;border-color:#bccbde;color:#425774;}
#ls3-answer-window .aw-src[data-src="题库"]{background:#d8f0e4;border-color:#9fcdb5;color:#176b46;}
#ls3-answer-window .aw-src[data-src="AI"]{background:#eee2ff;border-color:#c6a7e8;color:#7040a0;}
#ls3-answer-window .aw-src[data-src="批量"]{background:#dceaff;border-color:#a8c5ef;color:#22578f;}
#ls3-answer-window .aw-opt{background:#eef3f9;border-color:#c6d3e4;color:#2c405c;}
#ls3-answer-window .aw-opt.picked{background:#d6e8ff;border-color:#82afe8;color:#194e8a;}
#ls3-answer-window .aw-logtitle .aw-logauto{background:#e3edfa;border-color:#aec7e6;color:#285b9b;}
#ls3-answer-window .aw-logtitle .aw-logauto:hover{background:#d0e3fd;color:#194e8a;}
#ls3-answer-window .aw-log{background:#172235;border-color:#31445f;color:#d3deed;cursor:text;}
#ls3-answer-window .aw-log .lg-t,#ls3-answer-window .aw-log:empty::before{color:#99abc2;}
#ls3-answer-window .aw-foot{background:rgba(235,242,251,.65);border-color:#cbd7e6;}
`;
                document.head.appendChild(style);
            }
            const el = document.createElement('div');
            el.id = 'ls3-answer-window';
            el.innerHTML = `
                <div class="aw-head">
                    <span class="aw-title">答题面板</span>
                    <span class="aw-count" id="aw-count">—</span>
                    <span class="aw-close" id="aw-close" title="隐藏窗口">×</span>
                </div>
                <div class="aw-bars">
                    <div class="aw-bar grab" id="aw-bar-grab">
                        <div class="aw-bar-top">
                            <span class="aw-bar-name">抓题</span>
                            <span class="aw-bar-num" id="aw-grab-num">—</span>
                        </div>
                        <div class="aw-track" id="aw-grab-track" title="抓题在干什么？&#10;读页面课程树（.ant-tree 的 treeData）拿到每节的 courseSource id，再逐节 GET 拉题；不点节点、不切课。&#10;实测间隔 150ms 串行：121 节 / 213 题 / 约 31 秒 / 0 报错。&#10;&#10;读数：左边绿色=已抓到的节，右边红色=抓取失败的节，中间灰色=还没抓的节。">
                            <i class="aw-ok" id="aw-grab-ok"></i>
                            <i class="aw-bad" id="aw-grab-bad"></i>
                            <b class="aw-txt" id="aw-grab-txt">—</b>
                        </div>
                        <div class="aw-bar-sub" id="aw-grab-sub">未开始</div>
                    </div>
                    <div class="aw-bar answer" id="aw-bar-answer">
                        <div class="aw-bar-top">
                            <span class="aw-bar-name">答题 · <span style="color:#5fa8ff">题库</span> / <span style="color:#b592fa">AI</span></span>
                            <span class="aw-bar-num" id="aw-answer-num">—</span>
                        </div>
                        <div class="aw-track" id="aw-answer-track" title="答题在干什么？&#10;题目一抓到就送去取答案：服务端授权计费 → 题库命中直接返回 → 未命中才问 AI。&#10;不等全课抓完，按「有题就答」流水线推进。&#10;&#10;读数：左边蓝色=已拿到答案的题，右边红色=取答案失败的题，中间灰色=还没轮到。">
                            <i class="aw-ok" id="aw-answer-ok"></i>
                            <i class="aw-ai" id="aw-answer-ai"></i>
                            <i class="aw-bad" id="aw-answer-bad"></i>
                            <b class="aw-txt" id="aw-answer-txt">—</b>
                        </div>
                        <div class="aw-bar-sub" id="aw-answer-sub">待命</div>
                    </div>
                    <div class="aw-bar submit" id="aw-bar-submit">
                        <div class="aw-bar-top">
                            <span class="aw-bar-name">提交</span>
                            <span class="aw-bar-num" id="aw-submit-num">—</span>
                        </div>
                        <div class="aw-track" id="aw-submit-track" title="为什么提交要这么久？&#10;平台 submitAnswer 是滑动窗口配额（约 3 次 / 10 秒），实测 3.5 秒/题可以全程不撞限流。&#10;所以每题间隔 3500ms；撞到限流会等 3/6/9 秒重试。&#10;&#10;读数：左边绿色=已成功，右边红色=失败，中间灰色=还没提交。">
                            <i class="aw-ok" id="aw-submit-ok"></i>
                            <i class="aw-bad" id="aw-submit-bad"></i>
                            <b class="aw-txt" id="aw-submit-txt">—</b>
                        </div>
                        <div class="aw-bar-sub" id="aw-submit-sub">待命</div>
                    </div>
                </div>
                <div class="aw-q">
                    <div class="aw-meta">
                        <span class="aw-type" id="aw-type">—</span>
                        <span class="aw-src" id="aw-src">待作答</span>
                    </div>
                    <div class="aw-stem" id="aw-stem">等待题目…</div>
                    <div class="aw-opts" id="aw-opts"></div>
                </div>
                <div class="aw-logwrap">
                    <div class="aw-logtitle">
                        <span>日志</span>
                        <span class="aw-logauto" id="aw-logauto" title="自动滚到底部：开 / 关">自动滚动: 开</span>
                    </div>
                    <div class="aw-log" id="aw-log"></div>
                </div>
                <div class="aw-foot">
                    <div class="aw-now" id="aw-now">待命</div>
                    <div class="aw-last" id="aw-last"></div>
                </div>`;
            document.body.appendChild(el);
            el.querySelector('#aw-close').addEventListener('click', () => this.setOn(false));
            el.querySelector('#aw-logauto').addEventListener('click', (ev) => {
                this._autoScroll = !this._autoScroll;
                ev.currentTarget.textContent = '自动滚动: ' + (this._autoScroll ? '开' : '关');
            });
            this._el = el;
            this.bindDrag(el);
            utils.bindPanelDepth(el);
            this.applyAppearance();
            this._renderLog();
            return el;
        },

        bindDrag: function(el) {
            let drag = null;
            el.addEventListener('pointerdown', event => {
                if (event.button !== 0 || this.animation || event.target.closest('button,input,textarea,select,label,a,.aw-close,.aw-logauto,.aw-log,.aw-stem,.aw-opts')) return;
                const rect = el.getBoundingClientRect();
                drag = { x: event.clientX - rect.left, y: event.clientY - rect.top };
                el.style.left = rect.left + 'px'; el.style.top = rect.top + 'px';
                el.style.right = 'auto'; el.style.bottom = 'auto';
                el.classList.add('dragging');
                el.setPointerCapture(event.pointerId);
                event.preventDefault();
            });
            el.addEventListener('pointermove', event => {
                if (!drag) return;
                el.style.left = Math.max(0, Math.min(innerWidth - el.offsetWidth, event.clientX - drag.x)) + 'px';
                el.style.top = Math.max(0, Math.min(innerHeight - el.offsetHeight, event.clientY - drag.y)) + 'px';
            });
            const finish = () => { drag = null; el.classList.remove('dragging'); };
            el.addEventListener('pointerup', finish);
            el.addEventListener('pointercancel', finish);
            el.addEventListener('lostpointercapture', finish);
        },
        isOpen: false,
        animation: null,
        motionEffects: [],
        clearMotion: function(panel) { DevPanel.clearMotion.call(this, panel); },
        applyAppearance: function() {
            const el = this._el;
            if (!el) return;
            el.classList.toggle('panel-glass', currentConfig.glassBlur);
            el.style.setProperty('--glass-blur', currentConfig.glassBlurAmount + 'px');
            el.style.setProperty('--panel-opacity', currentConfig.panelOpacity / 100);
            if (!currentConfig.glassBlur) utils.resetPanelDepth(el);
        },
        show: function() {
            if (!this.isOn()) return;
            this.ensure();
            DevPanel.setOpen.call(this, true);
        },
        hide: function() { if (this._el) DevPanel.setOpen.call(this, false); },

        // ---- 三进度条状态：抓题 / 答题 / 提交（done=成功数，bad=失败数，total=总数） ----
        _bar: {
            grab: { done: 0, bad: 0, total: 0, sub: '未开始' },
            answer: { done: 0, bad: 0, total: 0, sub: '待命' },
            submit: { done: 0, bad: 0, total: 0, sub: '待命' }
        },

        // 答题（取答案）进度：题目一抓到就往这里推，不等全课抓完
        setAnswer: function(done, total, sub, bad, ai) {
            this._bar.answer = { done: done || 0, bad: bad || 0, total: total || 0, sub: sub || '', ai: ai || 0 };
            this._barPaintOnly('answer', this._bar.answer);
        },

        // 抓题进度：只重画进度条，不重建题目区
        // （高频调用，走 render() 会把整个面板推倒重建 → 每节一次全量重绘 + 触发 body MutationObserver）
        setGrab: function(done, total, sub, bad) {
            this._bar.grab = { done: done || 0, bad: bad || 0, total: total || 0, sub: sub || '' };
            this._barPaintOnly('grab', this._bar.grab);
        },
        // 提交进度：同上，每题只动条，不动题目
        setSubmit: function(done, total, sub, bad) {
            this._bar.submit = { done: done || 0, bad: bad || 0, total: total || 0, sub: sub || '' };
            this._barPaintOnly('submit', this._bar.submit);
        },
        _barPaintOnly: function(name, st) {
            if (!this._el) {
                if (!this.isOn()) return;   // 窗口关着就别为进度条把窗口拽出来
                this.ensure();
            }
            this._paintBar(name, st);
        },
        // 左绿（成功）/ 右红（失败）/ 中间灰（未做），与习题集 1.2.2 同一套读法
        _paintBar: function(name, st) {
            const el = this._el;
            if (!el) return;
            const okEl = el.querySelector('#aw-' + name + '-ok');
            const badEl = el.querySelector('#aw-' + name + '-bad');
            const txt = el.querySelector('#aw-' + name + '-txt');
            const num = el.querySelector('#aw-' + name + '-num');
            const sub = el.querySelector('#aw-' + name + '-sub');
            if (!okEl) return;
            const t = st.total > 0 ? st.total : 0;
            const fin = (st.done || 0) + (st.bad || 0);
            okEl.style.width = t ? ((st.done || 0) / t * 100).toFixed(2) + '%' : '0';
            badEl.style.width = t ? ((st.bad || 0) / t * 100).toFixed(2) + '%' : '0';
            if (name === 'answer') {
                const aiEl = el.querySelector('#aw-answer-ai');
                const ai = Math.min(st.done || 0, st.ai || 0);
                const bank = (st.done || 0) - ai;
                okEl.style.width = t ? (bank / t * 100).toFixed(2) + '%' : '0';
                if (aiEl) {
                    aiEl.style.left = t ? (bank / t * 100).toFixed(2) + '%' : '0';
                    aiEl.style.width = t ? (ai / t * 100).toFixed(2) + '%' : '0';
                }
            }
            if (txt) txt.textContent = t ? `${fin}/${t} · ${Math.round(fin / t * 100)}%` : '—';
            // 右上角直接给「数量」：抓题条是节数，答题/提交条是题数；失败数在下方说明行里
            if (num) num.textContent = t ? `${fin}/${t} ${name === 'grab' ? '节' : '题'}` : '—';
            if (sub) {
                sub.textContent = st.sub || '';
                sub.classList.toggle('done', t > 0 && fin >= t && !st.bad);
            }
        },

        // ---- 日志文本框：直接吃 Logger.buffer，180ms 节流重绘，默认滚底 ----
        _autoScroll: true,
        _logTimer: null,
        pushLog: function() {
            if (this._logTimer) return;
            this._logTimer = setTimeout(() => { this._logTimer = null; this._renderLog(); }, 180);
        },
        _renderLog: function() {
            const el = this._el;
            if (!el || !this.isOn()) return;   // 窗口没开就别刷（刷了也看不见，白费 DOM 变动）
            const box = el.querySelector('#aw-log');
            if (!box) return;
            const buf = (Logger && Logger.buffer) ? Logger.buffer.slice(-80) : [];
            if (!buf.length) { box.textContent = ''; return; }
            const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
            box.innerHTML = buf.map((e) => {
                const cls = e.type === 'success' ? 'lg-ok'
                    : e.type === 'error' ? 'lg-err'
                    : e.type === 'ai' ? 'lg-ai' : 'lg-ms';
                const detail = (currentConfig.logDetail && e.detail)
                    ? '\n  ' + esc(String(e.detail).split('\n').join('\n  ')) : '';
                return `<span class="lg-t">${esc(e.time)}</span> <span class="${cls}">${esc(e.message)}</span>${detail}`;
            }).join('\n');
            if (this._autoScroll) box.scrollTop = box.scrollHeight;
        },

        render: function() {
            if (!this.isOn()) return;
            const el = this.ensure();
            const d = this._data;
            const t = { single: '单选', multiple: '多选', judgment: '判断', batch: '批量' }[d && d.type] || '—';
            // 批量模式没有"第几题"的概念，显示共几题更有意义
            el.querySelector('#aw-count').textContent = d
                ? (d.type === 'batch' ? `共 ${d.index} 题` : `第 ${d.index}/${d.total} 题`)
                : '—';
            el.querySelector('#aw-type').textContent = t;
            const src = el.querySelector('#aw-src');
            src.textContent = (d && d.source) || '待作答';
            src.dataset.src = (d && d.source) || '';
            el.querySelector('#aw-stem').textContent = d ? d.stem : '等待题目…';
            const box = el.querySelector('#aw-opts');
            box.innerHTML = '';
            if (d) {
                d.options.forEach((o) => {
                    const b = document.createElement('div');
                    b.className = 'aw-opt' + (d.picked.indexOf(o.letter) >= 0 ? ' picked' : '');
                    b.textContent = `${o.letter}. ${o.text}`;
                    box.appendChild(b);
                });
            }
            el.querySelector('#aw-now').textContent = this._line.now;
            el.querySelector('#aw-last').textContent = this._line.last;
            this._paintBar('grab', this._bar.grab);
            this._paintBar('answer', this._bar.answer);
            this._paintBar('submit', this._bar.submit);
        },

        setLine: function(now, last) {
            this._line.now = now || '待命';
            if (last !== undefined) this._line.last = last;
            this.render();
        },

        // 【3.1.1】setQuestion / setPicked / setResult / waitManualSubmit / submitManual
        // 随手动作答链路整体删除：自动流水线只用三条进度条 + setLine 汇报状态。
        setSource: function(s) { if (this._data) { this._data.source = s; this.render(); } }
    };

    // ============================ 全课抓题（免切课，1.2.2 移植） ============================
    // 2026-11-05 实测（见 docs 交接）：页面课程树组件 .ant-tree 的 __vue__ 向上第 3 层有
    // $data.treeData，13 章 / 121 节，每节的 key 就是该节的 courseSource id（与地址栏 id= 同一套）。
    // 逐节 GET queryCourseQuestionRelaByMainId 即可一次拉完全部题目，不点节点、不切课。
    // 实测 150ms 串行：121 节 / 213 题 / 31 秒 / 0 报错。
    // ⚠️ 不要按 DOM 逐个 li 读 __vue__：嵌套 li 会指回父章节节点，读出来全是章名。
    const CourseScanner = {
        _bank: null,          // Map<courseId, questions[]>
        _flat: null,          // [{chapter, num, name, courseId, lesson}]
        _chapters: [],        // [{num, title, lessons:[{name, courseId, questions[]}]}] —— 按章提交用
        _running: false,
        _scanned: false,
        _done: 0,
        _total: 0,
        _qCount: 0,
        gap: 150,             // 每节之间间隔（ms）

        bank: function() {
            if (!this._bank) this._bank = new Map();
            return this._bank;
        },

        readTreeData: function() {
            try {
                const el = document.querySelector('.ant-tree');
                let v = el && el.__vue__;
                let hops = 0;
                while (v && hops < 16) {
                    hops++;
                    const d = v.$data || {};
                    if (Array.isArray(d.treeData) && d.treeData.length) return d.treeData;
                    v = v.$parent;
                }
            } catch (e) { /* 读不到就回退 */ }
            return null;
        },

        flatLessons: function(td) {
            const out = [];
            (td || []).forEach((ch) => {
                const kids = Array.isArray(ch && ch.children) ? ch.children : [];
                kids.forEach((n) => {
                    if (n && n.key) {
                        out.push({ chapter: String(ch.title || ''), name: String(n.title || ''), courseId: String(n.key) });
                    }
                });
            });
            return out;
        },

        // 已扫到就直接取，不再发请求
        questionsOf: function(courseId) {
            const b = this.bank();
            return b.has(String(courseId)) ? b.get(String(courseId)) : null;
        },

        chapterCount: function() {
            const td = this.readTreeData();
            return td ? td.filter((ch) => Array.isArray(ch.children) && ch.children.length).length : 0;
        },

        // opts.onLesson(sec)：每抓完一节就回调一次 {chapter, lesson, courseId, questions}
        // —— 全课自动答题靠它做「有题就答」的流水线，不必等 121 节全部抓完。
        scan: async function(opts) {
            const onLesson = (opts && typeof opts.onLesson === 'function') ? opts.onLesson : null;
            if (this._running) return;
            VideoApiAnswer.readContext();
            const gid = VideoApiAnswer.graphId;
            if (!gid) {
                Logger.add('error', '抓题：未取到 graphId', '请进入「我的课程 → 某门课」详情页（地址带 graphId=）');
                AnswerWindow.setGrab(0, 0, '未取到 graphId');
                return;
            }
            const td = this.readTreeData();
            if (!td) {
                Logger.add('error', '抓题：未读到页面课程树（treeData）', '需在 courseDetail 页、且课程树已展开过');
                AnswerWindow.setGrab(0, 0, '未读到课程树');
                return;
            }
            // 按章分组保留结构（照习题集：chapters → lessons → questions），提交时一章一章走
            this._chapters = td
                .filter((ch) => Array.isArray(ch.children) && ch.children.length)
                .map((ch, ci) => ({
                    num: String(ci + 1),
                    title: String(ch.title || ''),
                    lessons: ch.children.filter((n) => n && n.key).map((n) => ({
                        name: String(n.title || ''),
                        courseId: String(n.key),
                        questions: []
                    }))
                }));
            const flat = [];
            this._chapters.forEach((ch) => ch.lessons.forEach((l) => flat.push({
                chapter: ch, num: ch.num, name: l.name, courseId: l.courseId, lesson: l
            })));
            if (!flat.length) {
                Logger.add('error', '抓题：课程树里没解析到小节', 'treeData 有 ' + td.length + ' 个顶层节点');
                AnswerWindow.setGrab(0, 0, '没有小节');
                return;
            }
            this._flat = flat;
            this._total = flat.length;
            this._done = 0;
            this._qCount = 0;
            this._running = true;
            const chapters = this.chapterCount();
            Logger.milestone(`抓题开始：${chapters} 章 / ${flat.length} 节｜间隔 ${this.gap}ms｜免切课、不点节点`);
            AnswerWindow.setGrab(0, this._total, `0 节 · 0 题`);
            let fail = 0, empty = 0;
            for (let i = 0; i < flat.length; i++) {
                const it = flat[i];
                try {
                    const qs = await VideoApiAnswer.fetchQuestions(it.courseId, gid);
                    this.bank().set(it.courseId, qs);
                    if (it.lesson) it.lesson.questions = qs;   // 写回章结构，供按章提交
                    this._qCount += qs.length;
                    if (!qs.length) empty++;
                    // 流水线：本节题一落地就交给上层（答题/提交 worker 立刻开工）
                    if (onLesson) {
                        try { onLesson({ chapter: it.chapter, lesson: it.lesson, courseId: it.courseId, questions: qs }); }
                        catch (e) { Logger.add('error', '抓题回调异常：' + it.name, String((e && e.message) || e).slice(0, 80)); }
                    }
                } catch (e) {
                    fail++;
                    Logger.add('error', '抓题失败：' + it.name, String(e && e.message || e).slice(0, 80));
                }
                this._done = i + 1;
                AnswerWindow.setGrab(this._done, this._total, `${this._qCount} 题 · 空 ${empty} 节 · 失败 ${fail} 节`, fail);
                if (this._done % 10 === 0 || this._done === this._total) {
                    Logger.milestone(`抓题 ${this._done}/${this._total}｜已得 ${this._qCount} 题`);
                }
                if (i < flat.length - 1) await new Promise((r) => setTimeout(r, this.gap));
            }
            this._running = false;
            this._scanned = true;
            Logger.milestone(`抓题完成：${this._total} 节 / ${this._qCount} 题｜空 ${empty} 节、失败 ${fail} 节`);
            AnswerWindow.setGrab(this._total, this._total, `${this._qCount} 题 · 完成`);
            // 题量变了 ⇒ 提交进度条的全课分母跟着更新（完成度按已记绿/记红的题算）
            try { CourseProgress.paint(); } catch (e) {}
        },

        // 只扫当前节（不进全课循环时用）
        scanOne: async function(courseId) {
            VideoApiAnswer.readContext();
            const qs = await VideoApiAnswer.fetchQuestions(courseId, VideoApiAnswer.graphId);
            this.bank().set(String(courseId), qs);
            this._qCount = this._qCount + qs.length;
            AnswerWindow.setGrab(this._scanned ? this._total : 1, this._scanned ? this._total : 1,
                `${this._qCount} 题 · 仅本节`);
            return qs;
        }
    };

    // ============================ 全课进度（提交条的口径） ============================
    // bdm 2026-11-06 定：提交进度条不再只算「本节几题」，而是全课所有题的进度预览。
    // 一道题走完「答题（拿到答案）→ 提交（POST 成功）」两步才记绿；提交失败记红；没碰过是灰。
    // 已答跳过（账本命中）的题一律记绿 —— 它们本来就是之前提交成功的。
    const CourseProgress = {
        okIds: null,
        badIds: null,
        ansIds: null,     // 已取到答案的题（答题条口径）
        ansBad: null,     // 取答案失败的题（答题条红段）
        aiIds: null,
        targetCount: null,

        init: function() {
            if (!this.okIds) this.okIds = new Set();
            if (!this.badIds) this.badIds = new Set();
            if (!this.ansIds) this.ansIds = new Set();
            if (!this.ansBad) this.ansBad = new Set();
            if (!this.aiIds) this.aiIds = new Set();
            return this;
        },

        // 答完一题（拿到答案）；只有真拿到 letter 才记，记过的不重复记
        answered: function(id, source) {
            this.init();
            const k = String(id);
            if (this.ansIds.has(k)) return;
            this.ansBad.delete(k);
            this.ansIds.add(k);
            if (source === 'ai') this.aiIds.add(k);
            this.paintAnswer();
        },

        // 取答案失败一题（服务端报错 / AI 没回 / 空答案）
        answerFail: function(id) {
            this.init();
            const k = String(id);
            if (this.ansIds.has(k) || this.ansBad.has(k)) return;
            this.ansBad.add(k);
            this.paintAnswer();
        },

        // 答题条：分母 = 已抓到的题量（抓题还在跑时会一直涨）
        paintAnswer: function() {
            this.init();
            const t = this.targetCount == null ? (CourseScanner._qCount || 0) : this.targetCount;
            const ok = this.ansIds.size;
            const bad = this.ansBad.size;
            const ai = this.aiIds.size;
            const sub = `成功 ${ok}（题库 ${ok - ai}｜AI ${ai}）｜失败 ${bad}｜总题 ${t}`;
            AnswerWindow.setAnswer(ok, Math.max(t, ok + bad), sub, bad, ai);
        },

        // 总题数：抓过全课就用抓题得到的题量；没抓过就按已见题量兜底
        total: function() {
            this.init();
            return Math.max(this.targetCount == null ? (CourseScanner._qCount || 0) : this.targetCount, this.okIds.size + this.badIds.size);
        },

        done: function(id) {
            this.init();
            const k = String(id);
            this.badIds.delete(k);
            this.okIds.add(k);
            this.paint();
        },

        fail: function(id) {
            this.init();
            const k = String(id);
            this.badIds.add(k);
            this.paint();
        },

        forget: function(id) {
            this.init();
            const k = String(id);
            this.okIds.delete(k);
            this.badIds.delete(k);
        },

        reset: function() {
            this.okIds = new Set();
            this.badIds = new Set();
            this.ansIds = new Set();
            this.ansBad = new Set();
            this.aiIds = new Set();
            this.targetCount = null;
            this.paint();
            this.paintAnswer();
        },

        paint: function() {
            this.init();
            const t = this.total();
            const ok = this.okIds.size;
            const bad = this.badIds.size;
            const left = Math.max(0, t - ok - bad);
            const sub = t
                ? `全课 ${t} 题｜完成 ${ok + bad}｜剩 ${left}`
                : `已提交 ${ok} 题`;
            AnswerWindow.setSubmit(ok, t, sub, bad);
        }
    };

    // ============================ 提交（照抄习题集 1.2.2） ============================
    // 平台限流判定：只有这一种失败值得等；其它失败（参数错 / 无权限 / 题号不存在）
    // 重试多少次都不会变好，直接记失败，不空转。
    function isRateLimited(res) {
        try { return /请求频繁|稍后重试|too many|rate limit/i.test(JSON.stringify(res || {})); }
        catch (e) { return false; }
    }
    const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // 提交一批题。onProgress(done, ok, fail, total) 逐题回调 —— 进度条就是靠它驱动的。
    // 与习题集 1.2.2 的 submitItems 逐行同构，只是接口换成 3.0 的 VideoApiAnswer.submit。
    async function submitItems(items, onProgress) {
        const graphId = VideoApiAnswer.graphId || '';
        const paidFor = await AuthService.billingScope(graphId);
        const total = items.length;
        const gap = Math.max(200, Number(currentConfig.submitGap) || 3500);
        const maxRetry = Math.max(1, Number(currentConfig.submitRetry) || 3);
        let ok = 0, fail = 0, skip = 0, done = 0;
        const report = () => { if (onProgress) { try { onProgress(done, ok, fail, total); } catch (e) { /* UI 异常不影响提交 */ } } };
        report();
        for (const item of items) {
            const ready = AuthService.ensureReady(true);
            if (!ready.ok || item.paidFor !== paidFor) {
                Logger.add('error', `提交已停止：${ready.error || '该答案尚未经当前卡密计费，请重新取答案'}`);
                fail += total - done;
                report();
                break;
            }
            const letters = Array.isArray(item.letters) ? item.letters : [];
            if (!letters.length) {
                Logger.add('info', `跳过提交｜题号 ${item.q.id}：答案为空`);
                skip++; done++; report(); continue;
            }
            let success = false;
            let failure = '平台无响应';
            for (let attempt = 0; attempt < maxRetry; attempt++) {
                let res = null;
                try { res = await VideoApiAnswer.submit(item.q, letters, item.courseId, graphId); }
                catch (e) { res = { message: String(e && e.message || e) }; }
                if (res && (res.success === true || res.code === 200)) { success = true; break; }
                failure = res ? String(res.message || res.msg || res.code || '平台未返回失败原因').replace(/\s+/g, ' ').trim() : '平台无响应';
                if (!isRateLimited(res) || attempt + 1 >= maxRetry) break;
                Logger.add('info', `提交限流｜题号 ${item.q.id}：${failure}，${3 * (attempt + 1)} 秒后重试（${attempt + 1}/${maxRetry - 1}）`);
                await _sleep(3000 * (attempt + 1));    // 3 / 6 / 9 秒：平台限流约 6 秒恢复，等够再试
            }
            if (success) {
                ok++;
                // 【2026-11-06 对齐习题集】记账无条件：只要平台确认成功就写账本，
                // 与「跳过已答」开关无关。开关只决定「要不要拿账本来跳过」，
                // 若记账也受开关控制，关一次开关跑完 → 账本是空的 → 下次开开关全量重发 → 已答题被判错。
                AnsweredStore.add(item.q.id);
                try { VideoApiAnswer.submitted.add(item.q.id); } catch (e) {}
                Logger.add('success', `提交成功｜题号 ${item.q.id}｜答案 ${letters.join('')}`);
            } else {
                fail++;
                Logger.add('error', `提交失败｜题号 ${item.q.id}｜答案 ${letters.join('')}：${failure}`);
            }
            done++;
            report();
            await _sleep(gap);
        }
        return { ok: ok, fail: fail, skip: skip };
    }

    // ============================ 按章提交（照习题集 Submitter） ============================
    // 习题集是「一章一章」提交的：章节结构里拍平该章所有节的题 → 一次拿答案 → submitItems 逐题 POST。
    // 3.0 现在也走这条路：抓完整课，然后 13 章逐章跑，不再依赖当前停在哪一节。
    const CourseSubmitter = {
        _running: false,
        _sum: { ok: 0, bad: 0, total: 0, chapters: 0 },

        itemsOfChapter: function(ch) {
            const out = [];
            (ch.lessons || []).forEach((l) => {
                (l.questions || []).forEach((q) => {
                    const info = VideoApiAnswer.normalizeQuestion(q);
                    if (!info.text || !info.options.length) return;
                    out.push({ q: q, info: info, courseId: l.courseId, lesson: l.name });
                });
            });
            return out;
        },

        // 【3.4.3 平台直答】把平台随题下发的 correctAnswer 解析成选项字母。
        // 有的部署（ncepu）每道题都带正确答案，老站（sa.ycit）恒为 null。
        // 返回 [] 表示这题没有可用答案，调用方回落服务端。
        platformLetters: function(it) {
            const raw = it.q && it.q.correctAnswer;
            if (raw === null || raw === undefined) return [];
            const text = String(raw).trim();
            if (!text) return [];
            // "A" / "A,B,C,D" / "ABCD" 三种形态都出现实测过
            const letters = [...new Set(
                text.toUpperCase().replace(/[^A-Z]/g, '').split('').filter(c => /[A-Z]/.test(c))
            )];
            if (!letters.length) return [];
            // 校验：字母必须都是真实选项，且题型配得上
            if (letters.some(c => !it.info.options.some(o => o.letter === c))) return [];
            if (it.info.type !== 'multiple' && letters.length !== 1) return [];
            return letters;
        },

        // 所有答案统一经服务端授权、查库和计费，本地错题只用于纠正上报。
        // 平台答案仅前置上报，不在本地绕过原有取答流程。
        resolve: async function(items, graphId) {
            const need = [], map = new Map();
            const direct = [];          // 平台直答命中的题，稍后批量上报题库
            items.forEach((it, i) => {
                it.letters = [];
                it.seq = i + 1;
                const platform = this.platformLetters(it);
                if (platform.length) direct.push({ ...it, letters: platform });
                need.push({
                    seq: it.seq, stem: it.info.text,
                    options: it.info.options.map((o) => ({ letter: o.letter, text: o.text })),
                    kind: String(it.q.kind || ''), type: it.info.type
                });
                map.set(it.seq, it);
            });

            let lib = 0, ai = 0, cost = 0, errorDetail = '';

            // 先等待平台答案入库，再按原有取答及计费流程处理所有题目。
            if (direct.length) await this.reportPlatformAnswers(direct, graphId);
            const scopePaidFor = await AuthService.billingScope(graphId);

            if (need.length) {
                const ready = await AuthService.ensureReady();
                if (!ready.ok) return { error: ready.error || '授权校验未通过' };
                const res = await AuthService.answerBatch(graphId, need);
                if (!res || !res.success) return { error: res ? `${res.code || 'ERROR'}：${res.msg || '服务端未说明原因'}` : '服务端无响应' };
                const data = res.data || {};
                const paidFor = scopePaidFor;
                (data.answers || []).forEach((a) => {
                    const it = map.get(Number(a.seq));
                    if (!it) return;
                    const letters = [...new Set(String(a.answer || '').toUpperCase().split('').filter((c) => /[A-Z]/.test(c)))];
                    if (!letters.length || letters.some(c => !it.info.options.some(o => o.letter === c))
                        || (it.info.type !== 'multiple' && letters.length !== 1)) return;
                    it.letters = letters;
                    it.source = a.source;
                    it.paidFor = paidFor;
                });
                if (data.balance_cent !== undefined) {
                    const cached = AuthService.getCachedStatus();
                    if (cached) { cached.balance_cent = data.balance_cent; AuthService.setCachedStatus(cached); }
                    if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
                }
                lib = data.lib_hits || 0;
                ai = data.asked_ai || 0;
                cost = data.cost_cent || 0;
                errorDetail = data.ai_error || '';
            }

            return { lib, ai, cost, errorDetail };
        },

        // 平台直答答案上报题库：复用 /api/qbank/report（服务端不扣费，只校验卡密）。
        // 失败静默，不影响本地答题。
        reportPlatformAnswers: async function(items, graphId) {
            try {
                if (!currentConfig.cardKey) return 0;
                const gid = String(graphId || VideoApiAnswer.graphId || '').trim();
                const payload = [];
                const seen = new Set();
                for (const it of items) {
                    const key = it.q && it.q.id ? String(it.q.id) : '';
                    if (key && seen.has(key)) continue;
                    if (!it.info || !it.info.text || !it.info.options.length || !it.letters.length) continue;
                    const answer = it.letters.join('');
                    if (!answer) continue;
                    if (key) seen.add(key);
                    payload.push({
                        stem: it.info.text,
                        options: it.info.options.map((o) => ({ letter: o.letter, text: o.text })),
                        answer: answer,
                        kind: String(it.q.kind || ''),
                        chapter: String(it.chapter || '')
                    });
                    if (payload.length >= 300) break;
                }
                if (!payload.length) return 0;
                const res = await AuthService.reportQuestionBank(gid, payload);
                if (res && res.success) {
                    const saved = (res.data && res.data.saved) || 0;
                    Logger.add('info', `平台答案入库 ${saved} 题（免费，题库 corrected）`);
                    return saved;
                }
                Logger.add('info', '平台答案入库跳过', (res && res.code) + ' ' + (res && res.msg));
            } catch (e) {
                Logger.add('info', '平台答案入库异常', e && e.message);
            }
            return 0;
        },

        chapter: async function(ch, label, sum, graphId) {
            const all = this.itemsOfChapter(ch);
            if (!all.length) { Logger.milestone(`${label}｜第 ${ch.num} 章「${ch.title}」没有题，跳过`); return; }
            let todo = all;
            let skipped = 0;
            if (currentConfig.skipAnswered) {
                todo = all.filter((it) => {
                    if (AnsweredStore.has(it.q.id)) { skipped++; return false; }
                    return true;
                });
            }
            Logger.milestone(`${label}｜第 ${ch.num} 章「${ch.title}」｜${all.length} 题${skipped ? `（已答跳过 ${skipped}）` : ''}`);
            AnswerWindow.setSubmit(sum.ok, sum.total,
                `${label}｜第 ${ch.num} 章 ${todo.length} 题 · 取答案中`, sum.bad);
            if (!todo.length) {
                Logger.milestone(`第 ${ch.num} 章全部已提交过，跳过`);
                return;
            }
            const got = await this.resolve(todo, graphId);
            if (got.error) {
                Logger.add('error', `第 ${ch.num} 章取答案失败：${String(got.error).replace(/\s+/g, ' ').trim()}`);
                sum.bad += todo.length;
                AnswerWindow.setSubmit(sum.ok, sum.total, `${label}｜第 ${ch.num} 章 取答案失败`, sum.bad);
                return;
            }
            Logger.milestone(`第 ${ch.num} 章答案就绪：题库命中 ${got.lib}，问 AI ${got.ai}，扣 ${got.cost} 分`);
            const r = await submitItems(
                todo.map((it) => ({ q: it.q, courseId: it.courseId, letters: it.letters || [], paidFor: it.paidFor })),
                (done, ok, fail, total) => {
                    AnswerWindow.setSubmit(sum.ok + ok, sum.total,
                        `${label}｜第 ${ch.num} 章 ${done}/${total} · 成功 ${ok} 失败 ${fail}`, sum.bad + fail);
                }
            );
            sum.ok += r.ok;
            sum.bad += r.fail;
            Logger.milestone(`第 ${ch.num} 章提交：成功 ${r.ok} / 失败 ${r.fail}${r.skip ? ` / 空答案 ${r.skip}` : ''}`);
            AnswerWindow.setSubmit(sum.ok, sum.total,
                `第 ${ch.num} 章完成 · 成功 ${r.ok} 失败 ${r.fail}`, sum.bad);
        },

        all: async function() {
            if (this._running) { utils.showMessage('提交进行中，别重复点', 'info'); return; }
            VideoApiAnswer.readContext();
            const gid = VideoApiAnswer.graphId;
            const chapters = (CourseScanner._chapters || []).slice();
            if (!chapters.length) {
                Logger.add('error', '全课提交：还没抓题', '先点「全课抓题」把 121 节的题抓下来');
                utils.showMessage('先点「全课抓题」', 'warning');
                return;
            }
            if (!gid) { utils.showMessage('未取到 graphId', 'warning'); return; }
            this._running = true;
            this._abort = false;   // 每次开跑先清停止标志（FullCourseRunner.stop 会置 true）
            const totalQ = chapters.reduce((n, ch) => n + this.itemsOfChapter(ch).length, 0);
            const sum = { ok: 0, bad: 0, total: totalQ };
            this._sum = sum;
            AnswerWindow.setOn(true); AnswerWindow.show();
            Logger.milestone(`全课提交开始：${chapters.length} 章 / ${totalQ} 题｜间隔 ${currentConfig.submitGap}ms`);
            AnswerWindow.setSubmit(0, totalQ, `0/${totalQ} · 准备 ${chapters.length} 章`);
            try {
                for (let i = 0; i < chapters.length; i++) {
                    if (this._abort) { Logger.milestone(`全课提交：收到停止，已跑完 ${i} 章，剩余 ${chapters.length - i} 章未动`); break; }
                    await this.chapter(chapters[i], `第 ${i + 1}/${chapters.length} 章`, sum, gid);
                }
            } catch (e) {
                Logger.add('error', '全课提交异常', String(e && e.message || e));
            }
            this._running = false;
            const done = sum.ok + sum.bad;
            Logger.milestone(`全课提交完成：共 ${totalQ} 题｜成功 ${sum.ok}、失败 ${sum.bad}`);
            AnswerWindow.setSubmit(sum.ok, totalQ,
                sum.bad ? `完成 · 成功 ${sum.ok} 失败 ${sum.bad}` : `全部成功 ${sum.ok}`, sum.bad);
            utils.showMessage(`全课提交完成：成功 ${sum.ok}，失败 ${sum.bad}`, sum.bad ? 'warning' : 'success');
        }
    };

    // ============================ 未提交存货（3.1.1 · 落盘续跑） ============================
    // 答案取到但还没提交的题，连同答案一起写 GM（按 graphId 分桶）。
    // 刷新/中断后 start() 把存货灌回提交队列，autoSubmit 开着就自动续交；
    // 提交成功或确认已答即出库，失败保留等下轮重试。
    const PendingStore = {
        KEY: 'ls3_pending_v1',
        data: null,
        load: function() {
            if (this.data === null) {
                try { this.data = GM_getValue(this.KEY, {}) || {}; } catch (e) { this.data = {}; }
            }
            return this.data;
        },
        save: function() { try { GM_setValue(this.KEY, this.data); } catch (e) {} },
        bucket: function() {
            const gid = String(VideoApiAnswer.graphId || '');
            const all = this.load();
            if (!all[gid]) all[gid] = {};
            return all[gid];
        },
        has: function(id) { return !!this.bucket()[String(id)]; },
        put: function(item) { this.bucket()[String(item.q.id)] = item; this.save(); },
        remove: function(id) {
            const b = this.bucket();
            if (b[String(id)]) { delete b[String(id)]; this.save(); }
        },
        items: function() { return Object.values(this.bucket()); },
        size: function() { return Object.keys(this.bucket()).length; }
    };

    // ============================ 全课自动答题（3.1.0 · 三阶段流水线） ============================
    // bdm 定的行为：答题与抓题脚本一致 —— 全课抓题、逐题取答案、逐题提交，
    // 不点课程树、不播视频、不等平台弹窗；视频那条由 Pusher 独立跑，两边互不影响。
    // 3.1.1 起不再「抓完再答」：抓题每扫完一节就把该节题推进答题队列，
    // 答案一就绪就推进提交队列 —— 三条进度条各推各的，整体耗时 ≈ 提交耗时。
    // 触发：页面加载 3 秒后自动跑一轮；面板「一键完成课程中所有题目」随时手动重跑（跑动中变「停止本轮」）。
    const FullCourseRunner = {
        _running: false,
        _rounds: 0,          // 本页已跑轮数：同一页只自动跑一轮，重复触发直接忽略
        _stop: false,
        _ansQ: [],           // 待取答案：{q, info, courseId, chap, chapTitle}
        _subQ: [],           // 待提交：同上 + letters
        _scanDone: false,    // 抓题结束（答题 worker 靠它判断该不该收工）
        _ansDone: false,     // 答题结束（提交 worker 靠它判断该不该收工）
        _batch: 20,          // 每次问服务端的题量
        _paused: false,      // autoSubmit 关着时提交 worker 处于暂停态（只报一次日志）
        _stockIds: null,     // 落盘存货里已入队的题号（防止存货与抓题重复入队）

        // 前置体检：拿不到 graphId / token 就静默退出，避免在 myCourse 页刷一堆报错
        _blockReason: function() {
            try { VideoApiAnswer.readContext(); } catch (e) { /* 读不到就按缺条件处理 */ }
            if (!VideoApiAnswer.graphId) return '未取到 graphId（需在课程详情页）';
            if (!VideoApiAnswer.token) return '未取到登录 token';
            return '';
        },

        start: async function(reason) {
            if (this._running) { Logger.add('info', '全课自动答题：已在跑，忽略重复触发'); return; }
            if (this._rounds >= 1 && reason !== 'manual') return;
            const why = this._blockReason();
            if (why) { utils.log(`全课自动答题未启动：${why}`); return; }
            const ready = AuthService.ensureReady();
            if (!ready.ok) { ControlPanel.updateAnswerAccess(); return; }
            this._running = true;
            this._rounds++;
            this._stop = false;
            this._ansQ = [];
            this._subQ = [];
            this._scanDone = false;
            this._ansDone = false;
            this._paused = false;
            this._stockIds = new Set();
            this._selectedIds = new Set();
            this._syncOneKeyBtn(true);
            const gid = VideoApiAnswer.graphId;
            try {
                const live = await AuthService.refreshStatus();
                if (!live || !AuthService.ensureReady().ok) {
                    Logger.add('error', '答题未启动：授权状态校验失败，请刷新卡密状态');
                    return;
                }
                if (currentConfig.reviewData && currentConfig.reviewData !== '{}') {
                    const reported = await ReviewCollector.reportToServer(JSON.parse(currentConfig.reviewData));
                    if (currentConfig.reanswerOnly && !reported) {
                        Logger.add('error', '错题重答未启动：纠正答案上报失败，请检查网络后重试');
                        return;
                    }
                }
                const paidFor = await AuthService.billingScope(gid);
                // 只有当前卡密、账号、课程已付费的存货可以续交，旧版本地直出重新取答案。
                const stock = PendingStore.items();
                stock.forEach((it) => {
                    if (!it || !it.q || !it.letters || !it.letters.length) return;
                    if (it.paidFor !== paidFor) return;
                    if (currentConfig.reanswerOnly && !VideoApiAnswer.lookupLocalAnswer(VideoApiAnswer.normalizeQuestion(it.q).text)) return;
                    this._subQ.push(it);
                    this._stockIds.add(String(it.q.id));
                });
                if (this._subQ.length) {
                    Logger.milestone(`落盘续跑：${this._subQ.length} 题已有答案未提交，直接入提交队列`);
                }
                CourseProgress.reset();
                CourseProgress.targetCount = currentConfig.reanswerOnly ? 0 : null;
                AnswerWindow.setOn(true);
                AnswerWindow.show();
                AnswerWindow.setAnswer(0, 0, '待命');
                Logger.milestone(`全课自动答题开始（${reason}）：有题就答、有答案就提交｜每批 ${this._batch} 题`);
                // 两个 worker 先起来，抓题一边抓一边往队列里喂（真正的流水线）
                const pAns = this._answerer(gid);
                const pSub = this._submitter();
                if (!CourseScanner._chapters.length) {
                    if (currentConfig.expandChapters) {
                        try { await ChapterExpander.expandParentNodes(); } catch (e) { /* 展开失败仍尝试读 treeData */ }
                    }
                    Logger.milestone('全课自动答题：开始全课抓题…');
                    await CourseScanner.scan({ onLesson: (sec) => this._feed(sec) });
                } else {
                    // 复用已抓题单：一次性喂进队列，后面照样流水线走
                    Logger.milestone(`全课自动答题：复用已抓题单 ${CourseScanner._qCount} 题`);
                    (CourseScanner._chapters || []).forEach((ch) => {
                        (ch.lessons || []).forEach((l) => {
                            this._feed({ chapter: ch, lesson: l, courseId: l.courseId, questions: l.questions || [] });
                        });
                    });
                }
                this._scanDone = true;
                if (!CourseScanner._chapters.length) {
                    Logger.add('error', '全课自动答题中止：题单为空', '抓题没拿到东西，请手点「全课抓题」排查 treeData');
                    utils.showMessage('全课自动答题中止：没抓到题', 'error', 6000);
                    this._ansDone = true;
                    return;
                }
                await pAns;
                this._ansDone = true;
                await pSub;
                const sum = this._summary();
                Logger.milestone(`全课自动答题结束：取答案成功 ${sum.ans} 题、失败 ${sum.ansBad} 题｜提交成功 ${sum.ok}、失败 ${sum.bad}`);
                AnswerWindow.setLine('全课答题完成', sum.bad ? `失败 ${sum.bad} 题，可在「答题」页重跑` : `全部成功 ${sum.ok} 题`);
                utils.showMessage(`全课答题结束：提交成功 ${sum.ok}，失败 ${sum.bad}`, sum.bad ? 'warning' : 'success', 6000);
            } catch (e) {
                // 【3.4.4】异常必须能被外部看到。日志面板只显示一行、detail 还受开关控制，
                // 等于没有信息。这里把完整堆栈同时写进 localStorage（主世界可读），
                // 方便不打开 devtools 也能定位。
                const msg = String((e && e.message) || e);
                const stack = String((e && e.stack) || '')
                    .split('\n').slice(0, 6).map(s => s.trim()).join(' ← ');
                Logger.add('error', '全课自动答题异常：' + msg);
                try {
                    localStorage.setItem('__LS_LAST_ERROR__', JSON.stringify({
                        at: new Date().toISOString(), msg: msg, stack: stack
                    }));
                } catch (err) { /* localStorage 不可用时忽略 */ }
            } finally {
                this._running = false;
                this._syncOneKeyBtn(false);
            }
        },

        // 「一键完成课程中所有题目」按钮跑动中变「停止本轮」，停了变回来（面板可能重建，每次现查 DOM）
        _syncOneKeyBtn: function(running) {
            const b = document.getElementById('one-key-btn');
            if (!b) return;
            b.dataset.running = String(running);
            b.textContent = running ? '停止本轮' : '一键完成课程中所有题目';
        },

        _summary: function() {
            return {
                ans: CourseProgress.ansIds ? CourseProgress.ansIds.size : 0,
                ansBad: CourseProgress.ansBad ? CourseProgress.ansBad.size : 0,
                ok: CourseProgress.okIds ? CourseProgress.okIds.size : 0,
                bad: CourseProgress.badIds ? CourseProgress.badIds.size : 0
            };
        },

        // 一节题到手 → 逐题入「待取答案」队列（账本命中直接记绿，不进队列）
        _feed: function(sec) {
            const ch = sec.chapter || {};
            (sec.questions || []).forEach((q) => {
                if (this._stop) return;
                const id = String(q.id);
                if (currentConfig.reanswerOnly && !VideoApiAnswer.lookupLocalAnswer(VideoApiAnswer.normalizeQuestion(q).text)) return;
                if (this._selectedIds.has(id)) return;
                this._selectedIds.add(id);
                if (currentConfig.reanswerOnly) CourseProgress.targetCount = this._selectedIds.size;
                if (!currentConfig.reanswerOnly && currentConfig.skipAnswered && AnsweredStore.has(id)) {
                    CourseProgress.answered(id, 'bank');
                    CourseProgress.done(id);
                    return;
                }
                // 落盘存货里已有答案的题：已在提交队列里（start 时灌入），不重问服务端
                if (this._stockIds && this._stockIds.has(id)) {
                    CourseProgress.answered(id, 'bank');
                    return;
                }
                const info = VideoApiAnswer.normalizeQuestion(q);
                if (!info.text || !info.options.length) { CourseProgress.answerFail(id); return; }
                this._ansQ.push({
                    q: q, info: info, courseId: sec.courseId,
                    chap: ch.num || '', chapTitle: ch.title || ''
                });
            });
            CourseProgress.paintAnswer();
        },

        // Worker A：取答案。整批问一次服务端（本地错题库先命中，未命中才问 AI）
        _answerer: async function(gid) {
            while (!this._stop) {
                if (!this._ansQ.length) {
                    if (this._scanDone) return;
                    await _sleep(250);
                    continue;
                }
                const batch = this._ansQ.splice(0, this._batch);
                const done = CourseProgress.ansIds.size;
                AnswerWindow.setAnswer(done, Math.max(CourseProgress.total(), done + CourseProgress.ansBad.size + this._ansQ.length),
                    `取答案中｜队里还剩 ${this._ansQ.length} 题`, CourseProgress.ansBad.size, CourseProgress.aiIds.size);
                const got = await CourseSubmitter.resolve(batch, gid);
                if (got && got.error) {
                    batch.forEach((it) => CourseProgress.answerFail(it.q.id));
                    Logger.add('error', `取答案失败一批：${String(got.error).replace(/\s+/g, ' ').trim()}`);
                    continue;
                }
                let filled = 0;
                batch.forEach((it) => {
                    if (it.letters && it.letters.length) {
                        CourseProgress.answered(it.q.id, it.source);
                        filled++;
                        PendingStore.put(it);          // 落盘：刷新/中断后凭这份数据续跑
                        this._subQ.push(it);
                    } else {
                        CourseProgress.answerFail(it.q.id);
                    }
                });
                Logger.milestone(`答案就绪 ${filled}/${batch.length} 题（题库命中 ${got.lib || 0}｜问 AI ${got.ai || 0}）`);
                if (filled < batch.length) Logger.add('error', `取答案失败 ${batch.length - filled} 题：${got.errorDetail || '服务端未返回可用答案（缺失题号、空答案或选项不符）'}`);
            }
        },

        // Worker B：提交。单题串行，submitItems 内部已含 3.5s 间隔 + 限流退避 + 已答记账
        // 「答题后自动提交」= 提交队列的暂停/续交键：关着就不消费（存货全留 GM），
        // 重新打开原地续交；答案已落盘，此时刷新页面也不丢。
        _submitter: async function() {
            while (!this._stop) {
                if (!currentConfig.autoSubmit) {
                    // 没存货没队、答案也取完了：没啥可暂停的，直接收工（比如全课已答过的重跑）
                    if (this._ansDone && !this._subQ.length) return;
                    if (!this._paused) {
                        this._paused = true;
                        AnswerWindow.setSubmit(CourseProgress.okIds.size, Math.max(CourseProgress.total(), this._subQ.length),
                            `已暂停：答题后自动提交=关（存货 ${this._subQ.length} 题保留在盘）`, CourseProgress.badIds.size);
                        Logger.milestone(`自动提交已关：提交暂停，存货 ${this._subQ.length} 题保留；打开「答题后自动提交」即续交`);
                    }
                    await _sleep(500);
                    continue;
                }
                this._paused = false;
                if (!this._subQ.length) {
                    if (this._ansDone) return;
                    await _sleep(250);
                    continue;
                }
                const it = this._subQ.shift();
                // 提交前再查一次账本（习题集 pendingOf 的做法）：排队期间可能已被别处提交成功，
                // 已答的题**绝不能再 POST** —— 平台对已答题目重发会判错，跳过则不会。
                if (!currentConfig.reanswerOnly && currentConfig.skipAnswered && AnsweredStore.has(it.q.id)) {
                    CourseProgress.answered(it.q.id, it.source);
                    CourseProgress.done(it.q.id);
                    PendingStore.remove(it.q.id);   // 已答确认：存货出库
                    continue;
                }
                if (!it.letters || !it.letters.length) {
                    // 空答案不提交：submitItems 里也有一道同样的闸，这里提前拦，省一次无意义调用
                    CourseProgress.answerFail(it.q.id);
                    PendingStore.remove(it.q.id);
                    continue;
                }
                const r = await submitItems(
                    [{ q: it.q, courseId: it.courseId, letters: it.letters, paidFor: it.paidFor }],
                    (d, ok, fail) => {
                        AnswerWindow.setSubmit(CourseProgress.okIds.size + ok, CourseProgress.total(),
                            `提交中｜队里还剩 ${this._subQ.length} 题`, CourseProgress.badIds.size + fail);
                    }
                );
                if (r.ok) { CourseProgress.done(it.q.id); PendingStore.remove(it.q.id); }
                else { CourseProgress.fail(it.q.id); }   // 失败留存货，下轮/续跑重试
            }
        },

        // 停止：置标志，两个 worker 在下一轮循环退出（当前这一题/这一批会走完）
        stop: function() {
            this._stop = true;
            Logger.milestone('全课自动答题：收到停止指令，当前这批走完即止');
        }
    };

    // ============================ 答题处理逻辑 (完整还原) ============================
    const QuestionProcessor = {
        extractQuestionInfo: function(popup) {
            const info = { type: null, text: '', options: [] };
            try {
                const titleElement = popup.querySelector('.sub-title');
                if (titleElement) {
                    const txt = titleElement.textContent;
                    info.text = utils.cleanText(utils.removeHtml(txt)).replace(/^[(（]?(判断题|单选题|多选题)[)）][：:]?\s*/, '');
                    if (txt.includes('判断题')) info.type = 'judgment';
                    else if (txt.includes('单选题')) info.type = 'single';
                    else if (txt.includes('多选题')) info.type = 'multiple';
                }
                const optElems = popup.querySelectorAll('.ant-checkbox-wrapper, .ant-radio-wrapper');
                optElems.forEach((opt, index) => {
                    let optTxt = (opt.querySelector('.option') ? opt.querySelector('.option').textContent : opt.textContent).trim();
                    optTxt = optTxt.replace(/^[A-D][:：\.、]\s*/, '').replace(/^[0-9][:：\.、]\s*/, '');
                    if (optTxt) info.options.push({ index, text: optTxt, inputElement: opt.querySelector('input'), element: opt });
                });
                return info;
            } catch (e) { return null; }
        },
        generateRandomAnswer: function(info) {
            if (info.type === 'judgment') return Math.random() > 0.5 ? ['正确'] : ['错误'];
            if (info.type === 'single' && info.options.length) return [info.options[Math.floor(Math.random() * info.options.length)].text];
            if (info.type === 'multiple' && info.options.length) {
                const count = Math.max(1, Math.floor(Math.random() * info.options.length));
                const shuffled = [...info.options].sort(() => Math.random() - 0.5);
                return shuffled.slice(0, count).map(o => o.text);
            }
            return [''];
        },
        clearAllSelections: function(popup) {
            try {
                // 静默取消选中，不触发click（避免React事件处理器意外提交）
                popup.querySelectorAll('input:checked').forEach(input => {
                    input.checked = false;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                });
            } catch (e) {}
        },
        autoSubmitAnswer: function(popup) {
            if (!currentConfig.autoSubmit) return;
            let submitted = false; // 成功一次后阻止后续重试
            [500, 1000, 1500].forEach(delay => {
                setTimeout(() => {
                    if (submitted) return;
                    const btn = utils.findSubmitButton(popup);
                    if (btn && !btn.disabled && btn.offsetParent) {
                        if (utils.triggerButtonClick(btn)) {
                            submitted = true;
                            Logger.milestone('视频答题已自动提交');
                            utils.showMessage('已自动提交答案', 'success');
                        }
                    }
                }, delay);
            });
        },
        setAnswerToPage: async function(info, answers, popup) {
            let finalAnswers = answers;
            let useRandom = false;

            // [诊断] 记录 AI 原始答案与页面选项，用于定位"AI答对却勾错"
            Logger.milestone(`[诊断] AI答案=${JSON.stringify(answers)} | 选项文本=${JSON.stringify(info.options.map(o => o.text))}`);

            if (!answers || !answers.length || !utils.fuzzyMatchIndex(info.options.map(o => o.text), answers, currentConfig.matchRate).length) {
                if (currentConfig.randomAnswer) {
                    Logger.milestone(`[诊断] AI答案匹配失败，触发随机答题!`);
                    finalAnswers = this.generateRandomAnswer(info);
                    useRandom = true;
                } else {
                    utils.log('无可用答案且未开启随机答题');
                    return false;
                }
            }
            this.clearAllSelections(popup);
            await utils.wait(200);

            const matchIndices = utils.fuzzyMatchIndex(info.options.map(o => o.text), finalAnswers, currentConfig.matchRate);
            if (matchIndices.length === 0 && useRandom) {
                matchIndices.push(Math.floor(Math.random() * info.options.length));
            }

            Logger.milestone(`[诊断] finalAnswers=${JSON.stringify(finalAnswers)} | matchIndices=${JSON.stringify(matchIndices)} | useRandom=${useRandom}`);

            let successCount = 0;
            let expectedCount = 0;

            if (info.type === 'judgment') {
                expectedCount = 1;
                const isCorrect = finalAnswers[0].includes('对') || finalAnswers[0].includes('正确') || finalAnswers[0] === 'A';
                for (const opt of info.options) {
                    if ((isCorrect && (opt.text.includes('对') || opt.text.includes('正确'))) ||
                        (!isCorrect && (opt.text.includes('错') || opt.text.includes('错误')))) {
                        const verified = await utils.clickAndVerify(opt);
                        if (verified) successCount++;
                        break;
                    }
                }
            } else if (info.type === 'single') {
                // 单选：只勾选相似度最高的一个
                // （避免"包含"规则导致多个选项误匹配后全点，radio互斥最终停在最后一个）
                expectedCount = 1;
                let bestIdx = matchIndices[0];
                let bestScore = -1;
                for (const idx of matchIndices) {
                    if (!info.options[idx]) continue;
                    const score = utils.similarity(info.options[idx].text, finalAnswers[0]);
                    if (score > bestScore) { bestScore = score; bestIdx = idx; }
                }
                if (info.options[bestIdx]) {
                    const verified = await utils.clickAndVerify(info.options[bestIdx]);
                    if (verified) successCount++;
                }
            } else {
                expectedCount = matchIndices.length;
                for (const idx of matchIndices) {
                    if (info.options[idx]) {
                        const verified = await utils.clickAndVerify(info.options[idx]);
                        if (verified) successCount++;
                    }
                }
            }
            if (successCount > 0 && successCount === expectedCount) {
                utils.showMessage(`答题成功（${useRandom ? '随机答案' : 'AI答案'}）`, 'success');
                setTimeout(() => {
                    this.autoSubmitAnswer(popup);
                }, 300);
                return true;
            } else {
                utils.showMessage(`答题选项点击未生效，阻止自动提交`, 'error');
                return false;
            }
        },
        processQuestion: async function(popup) {
            if (isAnswering) { utils.showMessage('正在处理，请稍等', 'warning'); return; }
            isAnswering = true;
            try {
                const info = this.extractQuestionInfo(popup);
                if (!info || !info.type) { utils.showMessage('无法识别题目', 'error'); return; }
                Logger.milestone('检测到视频题目: ' + info.type + ' - ' + info.text.substring(0, 30) + '...');
                const options = info.options.map(o => o.text);

                // 调用 AI（答案与计费由服务端处理）
                const aiAnswers = await DeepSeekService.getAnswerFromDeepSeek(info.text, options, info.type);

                const result = await this.setAnswerToPage(info, aiAnswers, popup);
                if (result) {
                    Logger.milestone('视频答题成功: ' + info.text.substring(0, 20) + '...');
                }
            } catch (e) {
                Logger.add('error', '视频答题异常: ' + e.message);
                utils.showMessage(`答题异常: ${e.message}`, 'error');
            } finally {
                isAnswering = false;
            }
        }
    };

    // ============================ 考试模式处理模块 ============================
    const ExamProcessor = {
        // 检测是否为考试弹窗（.ant-modal-wrap 内含 .ant-form + 第X题格式）
        isExamModal: function(modal) {
            if (!modal) return false;
            const form = modal.querySelector('.ant-form');
            if (!form || form.children.length < 2) return false;
            const row1 = form.children[1];
            return row1 && /第\d+题/.test(row1.textContent);
        },

        // 从考试弹窗提取题目信息（复用 QuestionProcessor 的输出格式）
        extractExamQuestion: function(modal) {
            const info = { type: null, text: '', options: [], isExam: true };
            try {
                const form = modal.querySelector('.ant-form');
                if (!form || form.children.length < 2) return null;

                const row1 = form.children[1]; // 第X题：(题型)题目
                const rawText = row1.textContent.trim();

                // 提取题型
                const typeMatch = rawText.match(/(判断题|单选题|多选题)/);
                if (typeMatch) {
                    if (typeMatch[1] === '判断题') info.type = 'judgment';
                    else if (typeMatch[1] === '单选题') info.type = 'single';
                    else if (typeMatch[1] === '多选题') info.type = 'multiple';
                }
                // 提取题干（去掉"第X题：(题型)"前缀）
                info.text = rawText.replace(/^第\d+题[：:]\s*[(（]\s*(判断题|单选题|多选题)\s*[)）]\s*/, '').trim();

                // 提取选项（.ant-radio-wrapper 不含文本，需从父容器 .can-scroll 按 A：B：C：D：分割）
                const optionsDiv = form.children[2]; // .can-scroll
                if (optionsDiv) {
                    const radioWrappers = optionsDiv.querySelectorAll('.ant-radio-wrapper');
                    const raw = optionsDiv.textContent || '';
                    // 按 A：B：C：D：分割出选项文本
                    const parts = raw.split(/[A-D][：:]/);
                    parts.forEach((part, idx) => {
                        if (idx === 0 || !part) return; // 跳过第一个空段
                        const cleaned = part.replace(/\s+/g, ' ').trim();
                        if (cleaned && idx - 1 < radioWrappers.length) {
                            const wrapper = radioWrappers[idx - 1];
                            info.options.push({
                                index: idx - 1,
                                text: cleaned,
                                element: wrapper,
                                inputElement: wrapper ? wrapper.querySelector('input[type="radio"]') : null
                            });
                        }
                    });
                }

                return info;
            } catch (e) {
                utils.log('提取考试题目失败:', e);
                return null;
            }
        },

        // 选中考试选项
        selectExamOption: function(option) {
            if (!option) return false;
            try {
                if (option.inputElement) {
                    option.inputElement.click();
                    option.inputElement.checked = true;
                    option.inputElement.dispatchEvent(new Event('change', { bubbles: true }));
                } else if (option.element) {
                    option.element.click();
                }
                return true;
            } catch (e) {
                utils.log('选中考试选项失败:', e);
                return false;
            }
        },

        // 找到考试按钮（下一题/提 交）
        findExamButton: function(modal) {
            const form = modal.querySelector('.ant-form');
            if (!form || form.children.length < 4) return null;
            const btnDiv = form.children[3]; // .custom-btn
            if (!btnDiv) return null;
            // 优先找"提 交"，其次"下一题"
            const buttons = btnDiv.querySelectorAll('button');
            for (const btn of buttons) {
                const t = btn.textContent.trim().replace(/\s+/g, '');
                if (t === '提交' || t === '下一题') return btn;
            }
            return buttons[buttons.length - 1] || null;
        },

        // 判断是否是最后一题（按钮是"提 交"）
        isLastQuestion: function(modal) {
            const btn = this.findExamButton(modal);
            return btn ? btn.textContent.trim().replace(/\s+/g, '') === '提交' : false;
        },

        // 点击末题提交后，等待并确认平台的二次确认框。
        confirmExamSubmission: function() {
            return new Promise((resolve) => {
                let settled = false;
                const finish = (ok) => {
                    if (settled) return;
                    settled = true;
                    observer.disconnect();
                    clearTimeout(timer);
                    resolve(ok);
                };
                const tryConfirm = () => {
                    const dialog = [...document.querySelectorAll('.ant-modal-confirm')].reverse().find(item =>
                        item.getClientRects().length > 0 && /是否提交|确认提交试卷/.test(item.textContent || '')
                    );
                    if (!dialog) return;
                    const buttons = [...dialog.querySelectorAll('button')];
                    const confirmBtn = buttons.find(button =>
                        !button.disabled && /^(确定|确认|OK)$/i.test(button.textContent.trim().replace(/\s+/g, ''))
                    ) || dialog.querySelector('button.ant-btn-primary:not([disabled])');
                    if (!confirmBtn) return;
                    confirmBtn.click();
                    finish(true);
                };
                const observer = new MutationObserver(tryConfirm);
                observer.observe(document.body, { childList: true, subtree: true });
                const timer = setTimeout(() => finish(false), 2000);
                tryConfirm();
            });
        },

        // 处理单道考试题
        processExamQuestion: async function(modal) {
            if (examProcessing) return;
            examProcessing = true;

            try {
                const info = this.extractExamQuestion(modal);
                if (!info || !info.type) {
                    utils.log('无法识别考试题目');
                    examProcessing = false;
                    return;
                }

                Logger.milestone('检测到考试题目: ' + info.type + ' - ' + info.text.substring(0, 30) + '...');
                utils.log('考试题目:', { type: info.type, text: info.text.substring(0, 30) + '...', optionsCount: info.options.length });

                // 调用 AI 获取答案
                const options = info.options.map(o => o.text);
                const aiAnswers = await DeepSeekService.getAnswerFromDeepSeek(info.text, options, info.type);

                // 匹配答案
                let finalAnswers = aiAnswers;
                let useRandom = false;
                if (!aiAnswers || aiAnswers.length === 0 || !utils.fuzzyMatchIndex(info.options.map(o => o.text), aiAnswers, currentConfig.matchRate).length) {
                    if (currentConfig.randomAnswer) {
                        finalAnswers = info.type === 'judgment'
                            ? (Math.random() > 0.5 ? ['正确'] : ['错误'])
                            : [info.options[Math.floor(Math.random() * info.options.length)].text];
                        useRandom = true;
                    }
                }

                if (!finalAnswers || finalAnswers.length === 0) {
                    Logger.add('error', '考试无可用答案');
                    utils.log('无可用答案');
                    examProcessing = false;
                    return;
                }

                // 匹配选项索引
                const matchIndices = utils.fuzzyMatchIndex(info.options.map(o => o.text), finalAnswers, currentConfig.matchRate);
                if (matchIndices.length === 0 && useRandom) {
                    matchIndices.push(Math.floor(Math.random() * info.options.length));
                }

                // 选中答案
                let selected = false;
                if (info.type === 'judgment') {
                    const isCorrect = finalAnswers[0].includes('正确') || finalAnswers[0].includes('对');
                    for (const opt of info.options) {
                        const t = opt.text;
                        if ((isCorrect && (t.includes('正确') || t.includes('对'))) ||
                            (!isCorrect && (t.includes('错误') || t.includes('错')))) {
                            selected = this.selectExamOption(opt);
                            break;
                        }
                    }
                } else {
                    for (const idx of matchIndices) {
                        if (info.options[idx]) {
                            selected = this.selectExamOption(info.options[idx]) || selected;
                        }
                    }
                }

                if (selected) {
                    const answerLabel = useRandom ? '随机答案' : 'AI答案';
                    Logger.milestone('考试答题成功: ' + info.text.substring(0, 20) + '... (' + answerLabel + ')');
                    utils.showMessage(`考试答题成功（${answerLabel}）`, 'success');
                }

                // 自动翻到下一题 或 自动提交（独立开关）
                setTimeout(async () => {
                    const btn = this.findExamButton(modal);
                    if (!btn || !btn.offsetParent || btn.disabled) return;
                    const btnText = btn.textContent.trim().replace(/\s+/g, '');

                    if (btnText === '提交') {
                        if (currentConfig.examAutoSubmit) {
                            Logger.milestone('自动提交考试');
                            utils.log('自动提交考试');
                            btn.click();
                            const confirmed = await this.confirmExamSubmission();
                            if (confirmed) {
                                utils.showMessage('考试已确认提交', 'success');
                            } else {
                                Logger.add('error', '考试二次确认按钮未找到');
                                utils.showMessage('未找到考试二次确认，请手动确认提交', 'warning');
                            }
                        } else {
                            Logger.milestone('末题已答，等待手动提交');
                            utils.log('末题已答，等待手动提交');
                        }
                    } else if (btnText === '下一题') {
                        if (currentConfig.examAutoAdvance) {
                            utils.log('自动翻下一题');
                            btn.click();
                        }
                    }
                }, currentConfig.examAdvanceDelay);
            } catch (e) {
                Logger.add('error', '考试处理异常: ' + e.message);
                utils.log('考试处理异常:', e);
            } finally {
                // 延迟释放锁，给翻页留时间
                setTimeout(() => { examProcessing = false; }, currentConfig.examAdvanceDelay + 500);
            }
        }
    };

    // ============================ 考试批量并发答题 ============================
    // 【2.5.7】考试数据本地存储：单场次一份，逐批落盘。
    // 用途：刷新/崩溃后能续跑 —— 已全部拿到答案的批次直接跳过，不重复请求、不重复扣费。
    const EXAM_STORE_KEY = 'examJobStore';
    const ExamStore = {
        read: function() {
            const raw = GM_getValue(EXAM_STORE_KEY, null);
            return raw && typeof raw === 'object' ? raw : null;
        },
        write: function(job) {
            GM_setValue(EXAM_STORE_KEY, job);
        },
        wipe: function() {
            // 【2.5.21】GM_deleteValue 未在 @grant 中声明（沙箱不注入该 API），
            // 调用即抛 TypeError 并中断后续清理。写入 null 与删除在 read() 语义上等价。
            GM_setValue(EXAM_STORE_KEY, null);
        }
    };

    const ExamBatchProcessor = {
        hookInstalled: false,
        pending: false,
        running: false,
        activeRecordId: '',
        runId: 0,
        answers: new Map(),
        answerSources: new Map(),
        failedQuestions: new Set(),
        errors: [],
        completedBatches: 0,
        totalBatches: 0,
        runningBatches: 0,
        totalQuestions: 0,
        lastRecords: [],
        // 【2.5.18】本场题目的归一化全集（seq 按原始下标定格）；「重试未答出题目」靠它拿正确题号
        questionModels: [],
        // 【2.5.7】统计与调度状态
        stats: { requests: 0, failedBatches: 0 },  // requests = 真正发出的请求数（≈ 扣费次数）
        submitted: false,
        netFailStreak: 0,                          // 连续"网络类"失败批数（轻量熔断用）
        aborted: false,                            // 熔断停手标志
        abortReason: '',
        nextTokenAt: 0,                            // 令牌桶：下一张票的可用时刻
        adapt: { effective: 0, window: [], successStreak: 0, rateLimited: false },

        available: function() {
            // 【3.1.1】自动答题/AI 答题开关已删（恒开）：只看考试总开关
            return currentConfig.examEnabled;
        },
        isActive: function() {
            return this.pending || !!this.activeRecordId;
        },
        plan: function() {
            const batchSize = clampExamBatchSize(currentConfig.examBatchSize);
            const concurrency = clampExamConcurrency(currentConfig.examConcurrency);
            const total = this.totalQuestions || 0;
            const submits = total ? Math.ceil(total / batchSize) : 0;
            const waves = submits ? Math.ceil(submits / concurrency) : 0;
            return { batchSize: batchSize, concurrency: concurrency, total: total, submits: submits, waves: waves };
        },
        refreshPlanUI: function() {
            const el = document.getElementById('exam-plan-summary');
            if (!el) return;
            const p = this.plan();
            el.textContent = p.total
                ? `本次考试：共 ${p.total} 题｜单轮 ${p.batchSize} 题｜单次并发 ${p.concurrency} 轮\n总体提交次数：${p.submits} 次（分 ${p.waves} 波发完）`
                : `本次考试：单轮 ${p.batchSize} 题｜单次并发 ${p.concurrency} 轮\n总体提交次数：考试开始后按实际题数自动计算`;
        },
        updateStatus: function(message) {
            const el = document.getElementById('exam-batch-status');
            this.refreshPlanUI();
            const answerProgress = document.getElementById('exam-answer-progress');
            const answerCount = document.getElementById('exam-answer-count');
            const answerState = document.getElementById('exam-answer-state');
            if (answerState) answerState.textContent = this.cardErrorCode ? (this.cardErrorCode==='INSUFFICIENT_BALANCE'?'余额不足 · 已停止':'卡密错误 · 已停止') : this.balanceBlocked ? '余额不足 · 已停止' : this.running ? '答题中'
                : this.totalQuestions && this.answers.size >= this.totalQuestions ? '答题完成'
                : this.totalQuestions ? '未答完' : '未开始';
            const roundProgress = document.getElementById('exam-grab-progress');
            const roundCount = document.getElementById('exam-grab-count');
            const failureCount = document.getElementById('exam-failure-count');
            if (answerProgress) {
                answerProgress.max = Math.max(1, this.totalQuestions);
                answerProgress.value = Math.min(this.answers.size, this.totalQuestions);
            }
            if (answerCount) answerCount.textContent = this.totalQuestions
                ? `${this.answers.size}/${this.totalQuestions} 题已获取答案｜${Math.max(0, this.totalQuestions - this.answers.size)} 题未获取`
                : '等待考试开始';
            const total = Math.max(1, this.totalQuestions);
            const ai = [...this.answers.keys()].filter(id => this.answerSources.get(id) === 'ai').length;
            const library = this.answers.size - ai;
            const bad = [...this.failedQuestions].filter(id => !this.answers.has(id)).length;
            const libPart = document.getElementById('exam-library-part');
            const aiPart = document.getElementById('exam-ai-part');
            const badPart = document.getElementById('exam-failed-part');
            if (libPart) libPart.style.width = library / total * 100 + '%';
            if (aiPart) { aiPart.style.left = library / total * 100 + '%'; aiPart.style.width = ai / total * 100 + '%'; }
            if (badPart) badPart.style.width = bad / total * 100 + '%';
            if (answerProgress) {
                answerProgress.setAttribute('aria-valuemin', '0');
                answerProgress.setAttribute('aria-valuemax', String(this.totalQuestions));
                answerProgress.setAttribute('aria-valuenow', String(this.answers.size));
            }
            if (roundProgress) {
                roundProgress.max = Math.max(1, this.totalQuestions);
                roundProgress.value = Math.min(this.questionModels.length, this.totalQuestions);
            }
            const grabPart = document.getElementById('exam-grab-part');
            if (grabPart) grabPart.style.width = Math.min(this.questionModels.length, this.totalQuestions) / total * 100 + '%';
            if (roundCount) roundCount.textContent = this.totalQuestions
                ? `${this.questionModels.length}/${this.totalQuestions} 题已抓取`
                : '尚未开始';
            if (failureCount) failureCount.textContent = `失败批次：${this.stats.failedBatches}（不等于失败题数）`;
            if (!el) return;
            const upper = clampExamConcurrency(currentConfig.examConcurrency);
            const effective = this.adapt && this.adapt.effective ? this.adapt.effective : upper;
            const progress = this.totalBatches
                ? `批次 ${this.completedBatches}/${this.totalBatches}｜并发 ${this.runningBatches}/${effective}${effective < upper ? `（上限 ${upper}，已降级）` : ''}｜有效答案 ${this.answers.size}｜请求 ${this.stats.requests} 次`
                : '';
            const lastError = this.errors.length ? this.errors[this.errors.length - 1] : '';
            el.textContent = `批量答题：${message}${progress ? '\n' + progress : ''}${lastError ? `\n失败：${this.errors.length}｜${lastError}` : ''}`;
            el.style.color = this.errors.length ? '#cf1322' : '#555';
        },
        normalizeQuestion: function(q, index) {
            const options = ['a', 'b', 'c', 'd'].map((key, optionIndex) => ({
                letter: String.fromCharCode(65 + optionIndex),
                text: String(q['option' + key] || '').replace(/\s+/g, ' ').trim()
            })).filter(option => option.text);
            const kind = String(q.kind);
            return {
                id: String(q.id),
                seq: index + 1,
                kind,
                type: kind === '1' ? 'judgment' : kind === '3' ? 'multiple' : 'single',
                question: String(q.stem || q.question || '').replace(/\s+/g, ' ').trim(),
                options
            };
        },
        buildMessages: function(batch) {
            const baseSystem = DeepSeekService.buildSystemPrompt('default');
            const systemPrompt = baseSystem + '\n你将一次回答多道题。只能返回 JSON，不要解释，不要使用 Markdown。每项必须保留原题号 seq；answer 必须是字母数组。判断题和单选题数组只能有一个字母，多选题可有多个字母。';
            let userPrompt = '';
            if (!currentConfig.reviewMode && currentConfig.customUserPrompt && currentConfig.customUserPrompt.trim()) {
                userPrompt += currentConfig.customUserPrompt.trim() + '\n\n';
            }
            userPrompt += '请回答以下题目：\n' + JSON.stringify(batch.map(q => ({
                seq: q.seq,
                type: q.type,
                question: q.question,
                options: Object.fromEntries(q.options.map(option => [option.letter, option.text]))
            }))) + '\n返回格式：{"answers":[{"seq":题号,"answer":["A"]}]}';
            return {
                systemPrompt,
                userPrompt,
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ]
            };
        },
        parseResponse: function(raw, batch) {
            const expected = new Map(batch.map(question => [question.id, question]));
            const parsedAnswers = new Map();
            try {
                const cleaned = String(raw || '').replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
                const start = cleaned.indexOf('{');
                const end = cleaned.lastIndexOf('}');
                if (start < 0 || end <= start) return parsedAnswers;
                const data = JSON.parse(cleaned.slice(start, end + 1));
                if (!Array.isArray(data.answers)) return parsedAnswers;
                for (const item of data.answers) {
                    const id = String(item && item.id || '');
                    const question = expected.get(id) || batch.find(candidate => candidate.seq === Number(item && item.seq));
                    if (!question || parsedAnswers.has(question.id)) continue;
                    const rawLetters = Array.isArray(item.answer) ? item.answer : [item.answer];
                    const allowed = new Set(question.options.map(option => option.letter));
                    const letters = [...new Set(rawLetters.flatMap(value =>
                        String(value || '').toUpperCase().match(/[A-D]/g) || []
                    ).filter(letter => allowed.has(letter)))].sort();
                    if (question.type === 'multiple' ? letters.length > 0 : letters.length === 1) {
                        parsedAnswers.set(question.id, letters);
                    }
                }
            } catch (error) {}
            return parsedAnswers;
        },
        // 网络类失败可以重发；余额/卡密/提示词拦截类重发只会白扣额度
        // 【2.5.9】TIMEOUT 已移出：超时即失败，不拆批、不原样重发（客户端超时≠服务端没扣费，
        // 重发有双倍扣费风险，且白等最坏 216 秒）。用户可调小「单轮题数」或调大「等待超时」重跑。
        isRetryable: function(code) {
            return ['NETWORK_ERROR', 'BAD_RESPONSE', 'RATE_LIMITED'].indexOf(String(code || '')) >= 0;
        },
        isNetworkCode: function(code) {
            return EXAM_NET_CODES.indexOf(String(code || '')) >= 0;
        },
        // 【2.5.7】令牌桶：同步"预约"下一张票，保证全池任意两次请求的间隔 ≥ EXAM_MIN_REQUEST_INTERVAL。
        // 预约段内没有 await，所以并发调用会被原子地排成队列 —— 并发 8 也不会同时出站。
        reserveRequestSlot: async function(runId) {
            const myTurn = Math.max(Date.now(), this.nextTokenAt);
            this.nextTokenAt = myTurn + EXAM_MIN_REQUEST_INTERVAL;
            const wait = myTurn - Date.now();
            if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
            return runId === this.runId && !this.aborted;
        },
        stopForInsufficientBalance: function(message, code = 'INSUFFICIENT_BALANCE') {
            if (this.balanceBlocked) return;
            this.balanceBlocked = true;
            this.cardErrorCode = code;
            this.aborted = true;
            this.abortReason = code==='INSUFFICIENT_BALANCE'?'卡密余额不足，已停止答题':'卡密授权异常，已停止答题';
            ++this.runId;
            this.running = false;
            this.runningBatches = 0;
            this.pending = false;
            currentConfig.examEnabled = false;
            this.errors.push(message || this.abortReason);
            this.persist();
            this.syncExamModeUI();
            this.updateStatus(this.abortReason);
            AuthService.cardFailure(code,message);
            Logger.add('error', this.abortReason, message || 'INSUFFICIENT_BALANCE');
        },
        recoverAuthorization: function() {
            if (!this.balanceBlocked && !this.cardErrorCode) return;
            const ready=AuthService.checkReady();if(!ready.ok)return;
            ++this.runId;this.running=false;this.pending=false;this.runningBatches=0;
            this.aborted=false;this.balanceBlocked=false;this.cardErrorCode='';this.abortReason='';this.nextTokenAt=0;
            currentConfig.examEnabled=false;
            if(AuthService.cardFailureNotice){AuthService.cardFailureNotice.remove();AuthService.cardFailureNotice=null;}
            this.syncExamModeUI();this.updateStatus('授权已更新，请点击开始考试或重试未答出题目');
        },
        callBatch: async function(batch, runId) {
            if (runId !== this.runId || this.aborted || !batch.length) return { answers: new Map(), canRetry: false, retryable: false };
            const range = `第 ${batch[0].seq}-${batch[batch.length - 1].seq} 题`;
            const graphId = 'shared'; // 课程与考试共用一个题库，不依赖视频页缓存。
            // 【2.5.7】令牌桶整形：即便并发拉到 8，也按最小间隔匀速出站，避免瞬时峰值被限流
            const slotOk = await this.reserveRequestSlot(runId);
            if (!slotOk) return { answers: new Map(), canRetry: false, retryable: false };
            this.stats.requests++;
            // 【2.5.9】超时取「等待超时」滑块值（秒 → 毫秒），每次请求现读，改滑块即时生效
            const response = await AuthService.answerBatch(graphId, batch.map(q => ({
                seq: q.seq, stem: q.question, options: q.options, type: q.type, kind: q.kind
            })), clampExamRequestTimeout(currentConfig.examRequestTimeout) * 1000, true);
            if (runId !== this.runId) return { answers: new Map(), canRetry: false, retryable: false };
            if (!response || !response.success) {
                const code = response && response.code || 'UNKNOWN_ERROR';
                const message = response && response.msg || 'AI 请求失败';
                if (code === 'INSUFFICIENT_BALANCE') this.stopForInsufficientBalance(message);
                return { answers: new Map(), canRetry: false, retryable: this.isRetryable(code),
                    failInfo: { range: range, code: code, message: message } };
            }
            if (response.data && response.data.balance_cent !== undefined) {
                const cached = AuthService.getCachedStatus();
                if (cached) {
                    cached.balance_cent = Math.min(Number(cached.balance_cent), Number(response.data.balance_cent));
                    AuthService.setCachedStatus(cached);
                }
                if (ControlPanel.updateAuthStatusUI) ControlPanel.updateAuthStatusUI();
            }
            const answers = new Map();
            for (const item of (response.data && response.data.answers) || []) {
                const q = batch.find(q => q.seq === Number(item.seq));
                const letters = String(item.answer || '').toUpperCase().replace(/[^A-Z]/g, '').split('');
                if (!q || !letters.length || letters.some(letter => !q.options.some(o => o.letter === letter)) ||
                    (q.type !== 'multiple' && letters.length !== 1)) continue;
                answers.set(q.id, letters);
                this.answerSources.set(q.id, item.source === 'ai' ? 'ai' : 'library');
                this.failedQuestions.delete(q.id);
            }
            return { answers, canRetry: true, retryable: false };
        },
        // 整批重发：网络类失败按 2s / 4s 退避重试，最多 EXAM_RETRY_ATTEMPTS 次尝试
        callBatchWithRetry: async function(batch, runId) {
            let last = null;
            for (let attempt = 1; attempt <= EXAM_RETRY_ATTEMPTS; attempt++) {
                if (runId !== this.runId || this.aborted) return { answers: new Map(), canRetry: false, retryable: false };
                last = await this.callBatch(batch, runId);
                if (last.answers.size || !last.retryable || attempt >= EXAM_RETRY_ATTEMPTS) break;
                // 【2.5.7】退避加抖动（0.5~1.5 倍）：避免多个 worker 在同一毫秒一起重发又撞一次
                const wait = Math.round(EXAM_RETRY_BASE_DELAY * Math.pow(2, attempt - 1) * (1 - EXAM_JITTER + Math.random() * 2 * EXAM_JITTER));
                const info = last.failInfo || {};
                this.updateStatus(`${info.range || '当前批'} 请求失败，${Math.round(wait / 1000)} 秒后重试（第 ${attempt + 1}/${EXAM_RETRY_ATTEMPTS} 次尝试）`);
                Logger.add('info', `${info.range || '当前批'}请求失败，即将重试`,
                    `${info.code || ''} - ${info.message || ''}；等待 ${wait}ms`);
                await new Promise(resolve => setTimeout(resolve, wait));
            }
            if (last && !last.answers.size && last.failInfo) {
                this.errors.push(`${last.failInfo.range}：${last.failInfo.message}`);
                Logger.add('error', `${last.failInfo.range}批量答题失败`,
                    `${last.failInfo.code} - ${last.failInfo.message}（已尝试 ${EXAM_RETRY_ATTEMPTS} 次）`);
            }
            return last || { answers: new Map(), canRetry: false, retryable: false };
        },
        // 返回 { answers, failCode }：failCode 为 null 表示整批拿全，否则是最后一次失败的错误码
        answerBatch: async function(batch, runId) {
            const firstResult = await this.callBatchWithRetry(batch, runId);
            const first = firstResult.answers;
            const missing = batch.filter(question => !first.has(question.id));
            let lastCode = (firstResult.failInfo && firstResult.failInfo.code) || null;
            if (missing.length && firstResult.canRetry && runId === this.runId) {
                const retryResult = await this.callBatchWithRetry(missing, runId);
                for (const [id, answer] of retryResult.answers) first.set(id, answer);
                if (retryResult.failInfo) lastCode = retryResult.failInfo.code;
                if (first.size !== batch.length) {
                    this.errors.push(`第 ${batch[0].seq}-${batch[batch.length - 1].seq} 题仍缺 ${batch.length - first.size} 个答案`);
                }
            }
            return {
                answers: first,
                failCode: first.size === batch.length ? null : String(lastCode || 'INCOMPLETE_RESPONSE')
            };
        },
        // 【2.5.7】自适应降级 + 轻量熔断的记账入口：每批结束后调用一次
        recordBatchOutcome: function(batch, outcome) {
            for (const q of batch) {
                if (outcome && outcome.answers && outcome.answers.has(q.id)) this.failedQuestions.delete(q.id);
                else this.failedQuestions.add(q.id);
            }
            const ok = !!(outcome && outcome.answers && outcome.answers.size === batch.length);
            const code = outcome && outcome.failCode ? String(outcome.failCode) : (ok ? '' : 'INCOMPLETE_RESPONSE');
            if (!ok) this.stats.failedBatches++;
            // —— 自适应降级：按滑动窗口失败率调整有效并发（滑块给的是上限）——
            this.adapt.window.push(ok ? 1 : 0);
            while (this.adapt.window.length > EXAM_ADAPT_WINDOW) this.adapt.window.shift();
            const upper = clampExamConcurrency(currentConfig.examConcurrency);
            if (this.adapt.effective > upper) this.adapt.effective = upper;
            if (this.adapt.effective < 1) this.adapt.effective = 1;
            const fails = this.adapt.window.filter(value => !value).length;
            if (this.adapt.window.length >= EXAM_ADAPT_WINDOW &&
                fails / this.adapt.window.length > EXAM_ADAPT_FAIL_RATIO &&
                this.adapt.effective > 1) {
                const ratio = Math.round(fails / this.adapt.window.length * 100);
                this.adapt.effective = 1;
                Logger.add('warning', '考试并发已降级', `近 ${this.adapt.window.length} 批失败率 ${ratio}% → 有效并发降为 1`);
            }
            if (ok) {
                this.adapt.successStreak++;
                if (this.adapt.successStreak >= EXAM_ADAPT_RECOVER_STREAK &&
                    !this.adapt.rateLimited &&
                    this.adapt.effective < upper) {
                    this.adapt.effective++;
                    this.adapt.successStreak = 0;
                    Logger.add('info', '考试并发已回升', `连续 ${EXAM_ADAPT_RECOVER_STREAK} 批成功 → 有效并发升为 ${this.adapt.effective}`);
                }
            } else {
                this.adapt.successStreak = 0;
            }
            if (code === 'RATE_LIMITED') this.adapt.rateLimited = true;  // 被限流过：不再自动升档
            // —— 轻量熔断：只认"网络类"连环失败（余额/上游类不重试，谈不上连环白等）——
            if (!ok && this.isNetworkCode(code)) this.netFailStreak++;
            else this.netFailStreak = 0;
            if (this.netFailStreak >= EXAM_BREAKER_FAILS) this.tripBreaker();
        },
        // 轻量熔断：连续网络类失败 ⇒ 整池停手（不做冷却/探测/半开），已得答案保留
        tripBreaker: function() {
            if (this.aborted) return;
            this.aborted = true;
            this.abortReason = `网络异常，已停止答题（连续 ${this.netFailStreak} 批网络类失败，已得答案保留）`;
            Logger.add('error', '考试批量已熔断停手', this.abortReason);
            utils.showMessage('⚠️ 网络异常，已停止答题<br>已得答案已保留：可等网络恢复后重新运行继续，或关闭自动提交后手动提交', 'error', 10000);
            this.persist();
            this.updateStatus(this.abortReason);
        },
        // 续跑判定：整批题目都已在答案表里 ⇒ 这批不必再请求（省一次扣费）
        isBatchSatisfied: function(batch) {
            return batch.every(question => this.answers.has(String(question.id)));
        },
        // 【2.5.7】逐批落盘：答案 + 进度 + 统计；刷新/崩溃后可续跑
        persist: function() {
            if (!this.activeRecordId) return;
            try {
                ExamStore.write({
                    version: 1,
                    recordId: String(this.activeRecordId),
                    savedAt: Date.now(),
                    total: this.totalQuestions,
                    answers: [...this.answers.entries()].map(([id, letters]) => [id, [...letters]]),
                    stats: { requests: this.stats.requests, failedBatches: this.stats.failedBatches },
                    submitted: !!this.submitted
                });
            } catch (error) {
                Logger.add('warning', '考试进度落盘失败', error.message || String(error));
            }
        },
        // 续跑恢复：同场次且题目 id 仍对得上才采用；题库/场次变了就忽略，重新答题
        restore: function(recordId, questions) {
            const saved = ExamStore.read();
            if (!saved || String(saved.recordId) !== String(recordId) || !Array.isArray(saved.answers)) return 0;
            const valid = new Set(questions.map(question => String(question.id)));
            let restored = 0;
            for (const pair of saved.answers) {
                if (!Array.isArray(pair) || pair.length < 2) continue;
                const id = String(pair[0]);
                const letters = Array.isArray(pair[1]) ? pair[1].map(value => String(value)) : [];
                if (!valid.has(id) || !letters.length) continue;
                this.answers.set(id, letters);
                restored++;
            }
            if (saved.stats) {
                this.stats.requests = Number(saved.stats.requests) || 0;
                this.stats.failedBatches = Number(saved.stats.failedBatches) || 0;
            }
            this.submitted = !!saved.submitted;
            return restored;
        },
        // 「清除考试数据」：一键清掉本机保存的考试相关数据（答案 / 批次进度 / 统计读数）
        clearStoredData: function() {
            if (this.running) {
                utils.showMessage('正在答题，请等本轮结束后再清除', 'warning');
                return false;
            }
            ExamStore.wipe();
            this.answers = new Map();
            this.answerSources = new Map();
            this.failedQuestions = new Set();
            this.errors = [];
            this.stats = { requests: 0, failedBatches: 0 };
            this.netFailStreak = 0;
            this.aborted = false;
            this.balanceBlocked = false;
            this.cardErrorCode = '';
            this.abortReason = '';
            this.submitted = false;
            this.resetSlotButtons();
            this.completedBatches = 0;
            this.totalBatches = 0;
            this.totalQuestions = 0;
            this.runningBatches = 0;
            this.activeRecordId = '';
            // 【2.5.18】题目全集一并丢弃，避免「重试未答出题目」拿上一场的题号
            this.questionModels = [];
            this.adapt = { effective: clampExamConcurrency(currentConfig.examConcurrency), window: [], successStreak: 0, rateLimited: false };
            this.syncSubmitUI();
            this.updateStatus('考试数据已清除');
            Logger.add('info', '已清除考试数据', '答案 / 批次进度 / 统计读数均已清空');
            utils.showMessage('已清除本机保存的考试数据', 'info');
            return true;
        },
        findExamVm: function(recordId) {
            const root = document.querySelector('#app') && document.querySelector('#app').__vue__;
            const stack = root ? [root] : [];
            const seen = new Set();
            while (stack.length) {
                const vm = stack.pop();
                if (!vm || seen.has(vm)) continue;
                seen.add(vm);
                if (Array.isArray(vm.records) && String(vm.recordId || '') === String(recordId) && vm.param) return vm;
                for (const child of vm.$children || []) stack.push(child);
            }
            return null;
        },
        // 【2.5.12】不依赖 recordId 找「正在进行中的考试」页面：有题目数组 + 作答状态 + 提交方法即是
        // 用途：「一键完成」时用户已进考场但 startExam 请求已被闸门错过，就地起跑
        findActiveExamVm: function() {
            const root = document.querySelector('#app') && document.querySelector('#app').__vue__;
            const stack = root ? [root] : [];
            const seen = new Set();
            while (stack.length) {
                const vm = stack.pop();
                if (!vm || seen.has(vm)) continue;
                seen.add(vm);
                if (Array.isArray(vm.records) && vm.records.length && vm.param && typeof vm.submit === 'function') return vm;
                for (const child of vm.$children || []) stack.push(child);
            }
            return null;
        },
        syncDisplayedQuestion: function(vm) {
            const currentId = String(vm.model && vm.model.id || '');
            const value = vm.param[currentId];
            if (String(vm.model && vm.model.kind) === '3') {
                vm.options = Array.isArray(value) ? [...value] : [];
                vm.option = '';
            } else {
                vm.option = typeof value === 'string' ? value : '';
                vm.options = [];
            }
        },
        // 【2.5.12】考试模式相关 UI 的统一同步入口：开始按钮 / 自动提交开关 / 三个参数输入框 / 提交槽位
        // 「一键完成」改了配置后由它把界面一次性拉齐，避免界面与真实配置不一致
        syncExamModeUI: function() {
            const btn = document.getElementById('exam-start-btn');
            if (btn) {
                const on = !!currentConfig.examEnabled;
                btn.dataset.on = on ? '1' : '0';
                btn.textContent = on ? '■ 已开始 · 点击停止' : '▶ 开始考试';
            }
            const autoSwitch = document.getElementById('exam-auto-submit-switch');
            if (autoSwitch) {
                autoSwitch.checked = !!currentConfig.examAutoSubmit;
                const track = autoSwitch.nextElementSibling;
                if (track && track.classList.contains('switch-track')) track.classList.toggle('on', autoSwitch.checked);
            }
            this.syncExamNumberInputs();
            // 【2.5.15】计划摘要同样由当前配置派生，一并重算 —— 否则「一键完成」改了参数后这里会留旧值
            this.refreshPlanUI();
            this.syncSubmitUI();
        },
        // 三个参数输入框回填（配置被程序改写时同步显示值）
        syncExamNumberInputs: function() {
            const pairs = [
                ['exam-batch-size', currentConfig.examBatchSize],
                ['exam-concurrency', currentConfig.examConcurrency],
                ['exam-timeout', currentConfig.examRequestTimeout]
            ];
            for (const [id, value] of pairs) {
                const el = document.getElementById(id);
                if (el) el.value = value;
            }
        },
        // 【2.5.12】一键完成：套用推荐预设参数 + 开启自动提交 + 开启考试模式；
        // 若检测到已在考场（页面已有题目），就地起跑，不必等 startExam 请求再被捕获
        oneClickComplete: async function() {
            if (this.running) {
                utils.showMessage('正在答题中，无需重复点击', 'info');
                return;
            }
            // 1) 预设参数：预设 === 三个默认值（单一来源），稳优先，无需用户判断
            currentConfig.examBatchSize = EXAM_BATCH_SIZE_DEFAULT;
            currentConfig.examConcurrency = EXAM_CONCURRENCY_DEFAULT;
            currentConfig.examRequestTimeout = EXAM_TIMEOUT_DEFAULT;
            GM_setValue('examBatchSize', currentConfig.examBatchSize);
            GM_setValue('examConcurrency', currentConfig.examConcurrency);
            GM_setValue('examRequestTimeout', currentConfig.examRequestTimeout);
            // 2) 自动提交：一键完成的题眼 —— 跑完即交，不需要再回来点按钮
            // 【2.5.21】会话态：仅本场有效，不写盘
            currentConfig.examAutoSubmit = false;
            // 3) 考试模式总闸门
            currentConfig.examEnabled = true;
            this.syncExamModeUI();
            const presetText = `单轮 ${currentConfig.examBatchSize} 题｜并发 ${currentConfig.examConcurrency} 轮｜超时 ${currentConfig.examRequestTimeout} 秒`;
            Logger.milestone(`一键完成：已套用预设（${presetText}）并开启自动提交与考试模式`);
            // 4) 已在考场则立即起跑；未进考场则等 startExam 请求被捕获
            const vm = this.findActiveExamVm();
            const recordId = vm ? String(vm.recordId || '') : '';
            if (vm && recordId) {
                const saved = ExamStore.read();
                const alreadySubmitted = (saved && String(saved.recordId) === recordId && saved.submitted) || this.submitted;
                if (alreadySubmitted) {
                    utils.showMessage(`已套用预设参数并开启自动提交<br>检测到本场考试已提交过；如需重跑请先「清除考试数据」`, 'warning', 8000);
                    return;
                }
                utils.showMessage(`已套用预设参数（${presetText}）并开启自动提交<br>检测到进行中的考试，立即开始答题`, 'success', 6000);
                this.run(vm.records, recordId).catch(error => {
                    this.running = false;
                    this.errors.push(`批量答题异常：${error.message || error}`);
                    this.updateStatus('运行失败');
                });
            } else {
                utils.showMessage(`已套用预设参数（${presetText}）并开启自动提交<br>进入考试后将自动完成`, 'success', 6000);
            }
        },
        // 提交槽位 UI：开关常驻（关闭态也保留，随时可切回）；手动态两枚按钮（填入答案 / 提交本次考试）
        // 同排显示、自动态一起淡出 —— 层级与显隐规则与拆分前一致
        // 「无答案」不用 disabled，改成 data-empty 视觉 + data-tooltip 悬停提示
        syncSubmitUI: function() {
            const slot = document.querySelector('#exam-submit-slot');
            const label = document.querySelector('#exam-submit-label');
            const fillBtn = document.querySelector('#exam-fill-btn');
            const submitBtn = document.querySelector('#exam-manual-submit-btn');
            if (!slot || !submitBtn) return;
            const auto = false;
            if (label) label.textContent = auto ? '自动提交' : '手动提交';
            slot.classList.toggle('is-auto', auto);
            slot.classList.toggle('is-manual', !auto);
            // 【2.5.20】两枚按钮的可用性判据不同，不能共用一个 has：
            //   填入 —— 看脚本手里有没有答案（没答案就没东西可写）
            //   提交 —— 看卷面上有没有答案（清过数据 / 刷新过都该能交，这才是「能不能交」的真判据）
            const fillHas = !!(this.answers && this.answers.size);
            const submitHas = this.pageFilledCount() > 0;
            // 【2.5.19】文案表只剩 idle / busy —— 按钮不再有「已填入 / 已提交 / 重试填入 / 重试提交」任何终态
            this.renderSlotButton(fillBtn, fillHas,
                { idle: '填入答案', busy: '填入中…' },
                {
                    empty: '暂无已获取的答案，请先让批量答题跑一轮',
                    idle: '把已获取的答案写进考试页面（只填不交；答案不完整也会填入）',
                    busy: '正在把答案填入页面，请稍候'
                });
            this.renderSlotButton(submitBtn, submitHas,
                { idle: '提交本次考试', busy: '提交中…' },
                {
                    empty: '卷面上还没有作答，先点「填入答案」或在页面上自己答；空卷提交会白耗一次机会',
                    idle: '把页面上的答案提交（提交前二次确认；答案不完整会先告警）',
                    busy: '正在提交本次考试，请勿重复点击'
                });
        },
        // 单枚槽位按钮的文案 / 灰态 / 悬停提示（has = 脚本手里是否已有答案）
        // 【2.5.19】只剩 idle / submitting 两态：成功与失败都不挂终态、一律回 idle，成败由 toast 说
        renderSlotButton: function(btn, has, texts, tips) {
            if (!btn) return;
            const state = btn.dataset.state || 'idle';
            if (state === 'submitting') {
                btn.dataset.empty = '0';
                btn.textContent = texts.busy;
                btn.dataset.tooltip = tips.busy;
                return;
            }
            btn.dataset.empty = has ? '0' : '1';
            btn.textContent = texts.idle;
            btn.dataset.tooltip = has ? tips.idle : tips.empty;
        },
        // 【2.5.16】新一场考试 / 清空数据时把两枚槽位按钮复位 —— 保证不残留 busy 态
        // （2.5.19 起按钮已无成功/失败终态，此复位仍必要：防上一轮卡在「填入中…/提交中…」）
        resetSlotButtons: function() {
            for (const id of ['exam-fill-btn', 'exam-manual-submit-btn']) {
                const btn = document.getElementById(id);
                if (btn) btn.dataset.state = 'idle';
            }
        },
        // 只把答案写入页面（幂等、不提交）；allowPartial=true 时允许部分填写
        applyAnswersToPage: async function(records, recordId, runId, allowPartial) {
            if (runId !== this.runId) return null;
            if (!allowPartial && this.answers.size !== records.length) return null;
            const vm = this.findExamVm(recordId);
            if (!vm) {
                this.errors.push('无法访问考试页面答案状态');
                this.updateStatus('填写失败');
                return null;
            }
            let filled = 0;
            for (const record of records) {
                const id = String(record.id);
                const letters = this.answers.get(id);
                if (!letters || !letters.length) {
                    if (allowPartial) continue;
                    return null;
                }
                const value = String(record.kind) === '3' ? [...letters] : letters[0];
                if (typeof vm.$set === 'function') vm.$set(vm.param, id, value);
                else vm.param[id] = value;
                filled++;
            }
            this.syncDisplayedQuestion(vm);
            if (typeof vm.$nextTick === 'function') await new Promise(resolve => vm.$nextTick(resolve));
            this.updateStatus(`答案已填入页面 ${filled}/${records.length}`);
            return vm;
        },
        // 提交：跳到末题 + 触发页面提交 + 等二次确认
        examElapsedSeconds: function(vm){
            if(!vm || !vm.recordId)return null;
            let timing;try{timing=JSON.parse(sessionStorage.getItem('examTiming:'+vm.recordId)||'null');}catch(e){}
            if(!timing)return null;
            // 优先使用网页剩余时间，避免本机时钟与服务器时间偏差。
            if(Number.isFinite(timing.duration)&&timing.duration>0&&Number.isFinite(Number(vm.count))){
                return Math.max(0,timing.duration-Number(vm.count));
            }
            return Number.isFinite(timing.start)?Math.max(0,(Date.now()-timing.start)/1000):null;
        },
        commitExam: async function(records, vm) {
            const elapsed=this.examElapsedSeconds(vm);
            if(elapsed!==null && elapsed<60){
                const overlay=utils.showBigNotice('请满一分钟后再提交','考试已进行 '+Math.floor(elapsed)+' 秒。过早提交，网站不会统计成绩，会显示 0 分。请再等待 '+Math.ceil(60-elapsed)+' 秒后重新提交。','warning');
                const box=overlay.firstElementChild;
                box.style.background='#f8fafc';box.style.color='#173f82';
                this.updateStatus('考试不足一分钟，已暂停提交');
                return 'blocked';
            }

            if (!vm || typeof vm.submit !== 'function') {
                this.errors.push('无法访问考试页面答案状态');
                this.updateStatus('等待手动提交');
                // 【2.5.19】按钮不再留失败态，失败只靠 toast 说话 —— 这条分支原先只改状态条，补上 toast 免丢信息
                utils.showMessage('无法访问考试提交按钮，请在页面上手动提交', 'warning', 8000);
                return false;
            }
            if (records && records.length) {
                const last = records[records.length - 1];
                vm.index = records.length - 1;
                vm.seria = `第${records.length}题`;
                vm.model = Object.assign({}, last);
                vm.model.kind_text = String(last.kind) === '1' ? '判断题' : String(last.kind) === '3' ? '多选题' : '单选题';
                this.syncDisplayedQuestion(vm);
                if (typeof vm.$nextTick === 'function') await new Promise(resolve => vm.$nextTick(resolve));
            }
            const confirmation = ExamProcessor.confirmExamSubmission();
            vm.submit();
            const confirmed = await confirmation;
            this.submitted = !!confirmed;
            this.persist();
            this.updateStatus(confirmed ? '已确认提交，等待评分结果' : '二次确认失败，请手动提交');
            if (!confirmed) utils.showMessage('提交二次确认未完成，请在页面上手动确认', 'warning');
            return confirmed;
        },
        // 缺失题号文本（先带原始序号再过滤 —— 不能 filter 后再取 index，会错位成过滤后的下标）
        missingSeqText: function(records) {
            const missingSeqs = records
                .map((record, index) => ({ record: record, seq: index + 1 }))
                .filter(item => !this.answers.has(String(item.record.id)))
                .map(item => item.seq);
            return this.summarizeSeqs(missingSeqs);
        },
        // 【2.5.16】「提交本次考试」入口：纯提交（不再顺带填入答案 —— 填入由另一枚按钮负责）
        // 底部拦截：页面上一个答案都没有时不提交，避免白耗一次考试机会
        manualSubmit: async function() {
            // 【2.5.18】本场已提交过就不再交（原先靠按钮的「已提交」终态拦；按钮不再留态，改在入口拦）
            if (this.submitted) {
                Logger.add('warning', '提交被拦截：本场考试已提交过');
                utils.showMessage('本场考试已提交过，已拦截重复提交<br>如需重跑请先「清除考试数据」', 'warning', 8000);
                this.updateStatus('提交已拦截：本场已提交过');
                return 'blocked';
            }
            // 【2.5.20】不再依赖 activeRecordId / lastRecords（清过数据它们就是空的，会把提交整个废掉）：
            // 找不到内存记录时从页面上反查考试实例，判据一律以「卷面上有没有答案」为准
            const ctx = this.resolveExamContext();
            const vm = ctx.vm;
            const records = ctx.records;
            if (!vm) {
                utils.showMessage('无法访问考试页面，请保持在考试页面后重试', 'warning');
                this.updateStatus('提交失败：页面不可访问');
                return false;
            }
            const filled = this.countFilledOnPage(vm, records.length ? records : null);
            if (!filled) {
                Logger.add('warning', '提交被拦截：页面上没有任何答案');
                utils.showMessage('页面上还没有答案，已拦截本次提交<br>请先点「填入答案」，或自行在页面上作答后再提交', 'warning', 8000);
                this.updateStatus('提交已拦截：页面无答案');
                return 'blocked';
            }
            // 完整性只在「脚本手里确有答案清单」时才谈 —— 清过数据后 answers 为空，
            // 若照旧比对会误报「答案不完整 0/100」，而卷面其实是满的
            if (this.answers.size && records.length && this.answers.size !== records.length) {
                Logger.milestone(`提交：答案不完整 ${this.answers.size}/${records.length}（页面已填 ${filled}）`);
                utils.showMessage(`⚠️ 按手动意愿提交（答案不完整 ${this.answers.size}/${records.length}）<br>缺失题号：${this.missingSeqText(records)}`, 'warning', 8000);
            } else if (records.length) {
                Logger.milestone(`提交：答案完整，页面已填 ${filled}/${records.length}`);
            } else {
                Logger.milestone(`提交：页面已填 ${filled} 题（题目清单不在手上，以卷面为准）`);
            }
            return await this.commitExam(records, vm);
        },
        // 【2.5.16】「填入答案」入口：只把已得答案写进页面，不提交
        manualFill: async function() {
            if (!this.answers || !this.answers.size) {
                utils.showMessage('暂无已获取的答案，请先让批量答题跑一轮', 'warning');
                return false;
            }
            // 【2.5.20】同上：内存记录缺失时从页面反查，别让「清过数据」把填入也废掉
            const ctx = this.resolveExamContext();
            const records = ctx.records;
            const recordId = ctx.recordId;
            if (!records.length || !recordId) {
                utils.showMessage('尚无可填入的考试数据，请先让批量答题跑一轮', 'warning');
                return false;
            }
            const vm = await this.applyAnswersToPage(records, recordId, this.runId, true);
            if (!vm) {
                utils.showMessage('无法访问考试页面，请保持在考试页面后重试', 'warning');
                this.updateStatus('填入失败：页面不可访问');
                return false;
            }
            const filled = this.countFilledOnPage(vm, records);
            if (this.answers.size !== records.length) {
                Logger.milestone(`填入答案：不完整 ${this.answers.size}/${records.length}（页面已填 ${filled}）`);
                utils.showMessage(`已填入已得的答案 ${this.answers.size}/${records.length}<br>缺失题号：${this.missingSeqText(records)}`, 'warning', 8000);
            } else {
                Logger.milestone(`填入答案：完整 ${this.answers.size}/${records.length}，未提交`);
            }
            return true;
        },
        // 数一下页面上真的有答案的题数（提交前的拦截依据：看页面真实状态，不看脚本记忆）
        // 【2.5.20】records 允许缺省 —— 清除过数据 / 刷新过之后题目清单可能不在手上，
        // 此时直接数 param 里的非空项；判据始终是「卷面上有没有答案」，与脚本内存无关
        countFilledOnPage: function(vm, records) {
            if (!vm || !vm.param) return 0;
            const isNonEmpty = value => Array.isArray(value)
                ? value.length > 0
                : (value !== undefined && value !== null && String(value) !== '');
            let n = 0;
            if (Array.isArray(records) && records.length) {
                for (const record of records) {
                    if (isNonEmpty(vm.param[String(record.id)])) n++;
                }
                return n;
            }
            for (const key of Object.keys(vm.param)) {
                if (isNonEmpty(vm.param[key])) n++;
            }
            return n;
        },
        // 【2.5.20】解析当前考试上下文：优先用脚本内存；内存被清过（activeRecordId 为空）时
        // 直接从页面上反查正在进行的考试实例 —— 这样「清除考试数据」不会让提交功能失效
        resolveExamContext: function() {
            let records = this.lastRecords || [];
            let recordId = this.activeRecordId ? String(this.activeRecordId) : '';
            let vm = recordId ? this.findExamVm(recordId) : null;
            if (!vm) {
                const active = this.findActiveExamVm();
                if (active) {
                    vm = active;
                    if (!records.length && Array.isArray(active.records)) records = active.records;
                    if (!recordId) recordId = String(active.recordId || '');
                }
            }
            return { vm: vm, records: records, recordId: recordId };
        },
        // 【2.5.20】卷面上已作答的题数（找不到考试页面时为 0）
        // 「提交本次考试」的可用性判据用它 —— 只要卷子有答案就该能交，哪怕脚本手里是空的
        pageFilledCount: function() {
            const active = this.findActiveExamVm();
            if (!active) return 0;
            return this.countFilledOnPage(active, Array.isArray(active.records) && active.records.length ? active.records : null);
        },
        fillAnswers: async function(records, recordId, runId) {
            const vm = await this.applyAnswersToPage(records, recordId, runId, false);
            if (runId !== this.runId) return false;
            if (!vm) return false;
            if (!currentConfig.examAutoSubmit) {
                Logger.milestone(`自动提交已关闭：答案已填入页面 ${this.answers.size}/${records.length}，等待手动提交`);
                this.updateStatus(`答案已填入页面 ${this.answers.size}/${records.length}\n自动提交已关闭 → 请点击面板「手动提交」`);
                this.syncSubmitUI();
                return true;
            }
            return await this.commitExam(records, vm);
        },
        // 把缺失题号压成区间文本：61,62,...,70 -> 61-70
        summarizeSeqs: function(seqs) {
            if (!seqs.length) return '无';
            const sorted = [...seqs].sort((a, b) => a - b);
            const parts = [];
            let start = sorted[0];
            let prev = sorted[0];
            for (let i = 1; i <= sorted.length; i++) {
                const current = sorted[i];
                if (current === prev + 1) { prev = current; continue; }
                parts.push(start === prev ? String(start) : `${start}-${prev}`);
                start = current;
                prev = current;
            }
            return parts.join('、');
        },
        // 【2.5.18】手动重试：只把「上一轮没答出」的题重新交给 AI 跑一遍
        // 与「重跑整场」的区别：已答出的题不再请求（不重复扣费），已得答案与统计读数都保留
        retryMissing: async function() {
            if (this.running) {
                utils.showMessage('正在答题，请等本轮结束后再重试', 'warning');
                return false;
            }
            if (this.submitted) {
                utils.showMessage('本场考试已提交过，无需重试<br>如需重跑请先「清除考试数据」', 'warning', 8000);
                return false;
            }
            const records = this.lastRecords || [];
            const recordId = this.activeRecordId;
            if (!records.length || !recordId) {
                utils.showMessage('尚无可重试的考试数据，请先让批量答题跑一轮', 'warning');
                return false;
            }
            const allQuestions = this.questionModels && this.questionModels.length
                ? this.questionModels
                : records.map((record, index) => this.normalizeQuestion(record, index));
            const missing = allQuestions.filter(question => !this.answers.has(String(question.id)));
            if (!missing.length) {
                utils.showMessage('全部题目都已答出，无需重试', 'info');
                return false;
            }
            const missingText = this.summarizeSeqs(missing.map(question => question.seq));
            Logger.milestone(`手动重试未答出题目 ${missing.length}/${allQuestions.length}，题号：${missingText}`);
            utils.showMessage(`重新请求 ${missing.length} 道未答出的题目<br>题号：${missingText}`, 'info', 6000);
            this.run(records, recordId, { append: true }).catch(error => {
                this.running = false;
                this.errors.push(`重试未答出题目异常：${error.message || error}`);
                this.updateStatus('重试失败');
            });
            return true;
        },
        // 【2.5.18】options.append = 重试模式：保留已得答案 / 统计 / 已提交标记，只把「未答出」的题再跑一遍
        run: async function(records, recordId, options) {
            const append = !!(options && options.append);
            const runId = ++this.runId;
            this.running = true;
            this.activeRecordId = String(recordId);
            if (!append) {
                this.lastRecords = records;
                this.answers = new Map();
                this.answerSources = new Map();
                this.failedQuestions = new Set();
                this.errors = [];
                // 【2.5.7】每轮开始重置统计与调度状态（续跑恢复会随后覆盖统计）
                this.stats = { requests: 0, failedBatches: 0 };
                this.submitted = false;
                // 【2.5.16】新一场考试：槽位按钮状态一并复位，否则上一场遗留的态会一直挂着
                this.resetSlotButtons();
            }
            this.netFailStreak = 0;
            this.aborted = false;
            this.balanceBlocked = false;
            this.cardErrorCode = '';
            this.abortReason = '';
            this.nextTokenAt = 0;
            this.syncSubmitUI();
            // 本轮进度计数每轮从零起（重试轮也一样）
            this.completedBatches = 0;
            this.runningBatches = 0;
            // 本轮运行的参数在开始时定格：中途拖动滑块不会打乱正在跑的批次划分
            const batchSize = clampExamBatchSize(currentConfig.examBatchSize);
            const concurrency = clampExamConcurrency(currentConfig.examConcurrency);
            // 题目全集（本场不变量）：seq 按原始下标定格，重试子集沿用同一套序号，缺失题号才不会错位
            const allQuestions = append && this.questionModels && this.questionModels.length
                ? this.questionModels
                : records.map((record, index) => this.normalizeQuestion(record, index));
            this.questionModels = allQuestions;
            this.totalQuestions = allQuestions.length;
            // 正常模式跑全集；重试模式只跑「答案表里还没有」的那部分（已答出的不重复请求）
            const questions = append
                ? allQuestions.filter(question => !this.answers.has(String(question.id)))
                : allQuestions;
            this.refreshPlanUI();
            const invalid = questions.filter(question => !question.id || !question.question || !question.options.length);
            if (invalid.length) {
                this.errors.push(`${invalid.length} 道题缺少题干或选项`);
                this.running = false;
                this.updateStatus('题目解析失败');
                return;
            }
            // 【2.5.7】续跑：同场次已有落盘答案则恢复；已拿全答案的批次随后会被跳过（不重复扣费）
            const restored = this.restore(String(recordId), allQuestions);
            if (restored) {
                Logger.add('info', '考试续跑', `已从本地恢复 ${restored} 条答案，已完成的批次将跳过`);
            }
            // 【2.5.18】恢复出的「已提交」不再挂到按钮上（按钮无终态）；重复提交由 manualSubmit 入口拦截
            this.syncSubmitUI();
            const ready = await AuthService.ensureReady();
            if (!ready.ok || runId !== this.runId) {
                if (['INSUFFICIENT_BALANCE','CARD_NOT_FOUND','CARD_DISABLED','CARD_EXPIRED','ACCOUNT_MISMATCH','CARD_NOT_ACTIVATED','CARD_REQUIRED','ACCOUNT_REQUIRED'].includes(ready.code)) this.stopForInsufficientBalance(ready.error,ready.code);
                if (!ready.ok) this.errors.push(ready.error);
                this.running = false;
                this.updateStatus('授权校验失败');
                return;
            }
            const batches = [];
            for (let index = 0; index < questions.length; index += batchSize) {
                batches.push(questions.slice(index, index + batchSize));
            }
            this.totalBatches = batches.length;
            this.adapt = { effective: concurrency, window: [], successStreak: 0, rateLimited: false };
            this.updateStatus(`已捕获 ${questions.length} 题，AI 答题中${restored ? `（续跑，已恢复 ${restored} 条）` : ''}`);
            let cursor = 0;
            const pool = { active: 0 };
            // 许可闸门：worker 数固定为滑块上限，但同一时刻真正出站的批数由 adapt.effective 放行
            const acquire = async () => {
                while (runId === this.runId && !this.aborted && pool.active >= this.adapt.effective) {
                    await new Promise(resolve => setTimeout(resolve, 60));
                }
                if (runId !== this.runId || this.aborted) return false;
                pool.active++;
                return true;
            };
            const worker = async () => {
                while (runId === this.runId && !this.aborted) {
                    const batchIndex = cursor++;
                    if (batchIndex >= batches.length) return;
                    const batch = batches[batchIndex];
                    // 续跑：整批已拿到答案 ⇒ 跳过，不再请求（省扣费）
                    if (this.isBatchSatisfied(batch)) {
                        this.completedBatches++;
                        this.updateStatus(`第 ${batchIndex + 1} 批已有答案，跳过`);
                        continue;
                    }
                    const allowed = await acquire();
                    if (!allowed) return;
                    this.runningBatches++;
                    this.updateStatus(`处理第 ${batchIndex + 1} 批`);
                    try {
                        const outcome = await this.answerBatch(batch, runId);
                        if (runId !== this.runId) return;
                        for (const [id, answer] of outcome.answers) this.answers.set(id, answer);
                        this.recordBatchOutcome(batch, outcome);
                        this.persist();
                    } catch (error) {
                        this.errors.push(`第 ${batchIndex + 1} 批异常：${error.message || error}`);
                        this.recordBatchOutcome(batch, { answers: new Map(), failCode: 'EXCEPTION' });
                        this.persist();
                    } finally {
                        pool.active--;
                        if(runId===this.runId){
                            this.runningBatches--;
                            this.completedBatches++;
                            this.updateStatus(`第 ${batchIndex + 1} 批完成`);
                        }
                    }
                }
            };
            await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
            if (runId !== this.runId) return;
            this.running = false;
            this.persist();
            this.syncSubmitUI();
            if (this.aborted) {
                this.updateStatus(this.abortReason);
                return;
            }
            // 【2.5.18】完整性一律按「本场全集」判定 —— 重试轮只跑了缺失子集，不能用子集长度比
            if (this.answers.size !== allQuestions.length) {
                const missingSeqs = allQuestions.filter(question => !this.answers.has(question.id)).map(question => question.seq);
                const missingText = this.summarizeSeqs(missingSeqs);
                this.updateStatus(`答案不完整 ${this.answers.size}/${allQuestions.length}，已停止自动提交\n缺失题号：${missingText}`);
                Logger.add('error', `考试答案不完整 ${this.answers.size}/${allQuestions.length}，缺失题号：${missingText}`);
                utils.showMessage(`⚠️ 考试答案不完整（${this.answers.size}/${allQuestions.length}），已停止提交<br>缺失题号：${missingText}<br>可点「重试未答出题目」再试，或先调大「等待超时」`, 'warning', 9000);
                return;
            }
            // 填入用整场的原始题面（重试轮传子集会让 applyAnswersToPage 的完整性校验对不上）
            await this.fillAnswers(this.lastRecords || records, recordId, runId);
            this.syncSubmitUI();
        },
        captureStartExam: function(data) {
            this.pending = false;
            const result = data && data.success && data.result;
            if(result && result.id){
                const start=Date.parse(String(result.startTime||result.createTime||'').replace(/-/g,'/'));
                const timing={start:Number.isFinite(start)?start:Date.now(),duration:Number(result.examTime)*60};
                try{sessionStorage.setItem('examTiming:'+result.id,JSON.stringify(timing));}catch(e){}
            }
            const records = result && result.records;
            if (!this.available() || !Array.isArray(records) || !records.length || !result.id) {
                if (!this.activeRecordId) this.updateStatus('等待考试开始');
                return;
            }
            if (this.activeRecordId === String(result.id)) return;
            this.run(records, String(result.id)).catch(error => {
                this.running = false;
                this.errors.push(`批量答题异常：${error.message || error}`);
                this.updateStatus('运行失败');
            });
        },
        boot: function() {
            if (this.hookInstalled) return;
            this.hookInstalled = true;
            const self = this;
            const originalOpen = XMLHttpRequest.prototype.open;
            XMLHttpRequest.prototype.open = function(method, url) {
                this.__examBatchUrl = String(url || '');
                if (this.__examBatchUrl.includes('/jcedutec/exam/startExam')) {
                    self.pending = true;
                    self.updateStatus('等待考试题目');
                }
                return originalOpen.apply(this, arguments);
            };
            const originalSend = XMLHttpRequest.prototype.send;
            XMLHttpRequest.prototype.send = function() {
                if (this.__examBatchUrl && this.__examBatchUrl.includes('/jcedutec/exam/startExam')) {
                    this.addEventListener('load', () => {
                        let data = this.response;
                        if (typeof data === 'string') {
                            try { data = JSON.parse(data); } catch (error) { data = null; }
                        }
                        self.captureStartExam(data);
                    }, { once: true });
                    this.addEventListener('error', () => { self.pending = false; self.updateStatus('考试题目请求失败'); }, { once: true });
                }
                return originalSend.apply(this, arguments);
            };
            const originalFetch = window.fetch;
            if (typeof originalFetch === 'function') {
                window.fetch = async function(input, init) {
                    const url = typeof input === 'string' ? input : input && input.url || '';
                    if (String(url).includes('/jcedutec/exam/startExam')) {
                        self.pending = true;
                        self.updateStatus('等待考试题目');
                    }
                    const response = await originalFetch.apply(this, arguments);
                    if (String(url).includes('/jcedutec/exam/startExam')) {
                        response.clone().json().then(data => self.captureStartExam(data)).catch(() => {
                            self.pending = false;
                            self.updateStatus('考试题目响应解析失败');
                        });
                    }
                    return response;
                };
            }
            if ((location.hostname === '127.0.0.1' || location.protocol === 'file:') && !window.__labSafetyExamMockInstalled) {
                window.__labSafetyExamMockInstalled = true;
                window.addEventListener('lab-safety:mock-exam', event => this.captureStartExam(event.detail));
            }
            this.updateStatus('等待考试开始');
        }
    };

    // 只暴露诊断快照，不暴露答案内容或内部可变对象。
    window.__labSafetyExamBatchDebug = () => ({
        pending: ExamBatchProcessor.pending,
        running: ExamBatchProcessor.running,
        activeRecordId: ExamBatchProcessor.activeRecordId,
        completedBatches: ExamBatchProcessor.completedBatches,
        totalBatches: ExamBatchProcessor.totalBatches,
        totalQuestions: ExamBatchProcessor.totalQuestions,
        questionModels: ExamBatchProcessor.questionModels.length,
        submitted: ExamBatchProcessor.submitted,
        runningBatches: ExamBatchProcessor.runningBatches,
        answerCount: ExamBatchProcessor.answers.size,
        errors: [...ExamBatchProcessor.errors]
    });

    // ============================ 推进器（核心循环，3.0 重写） ============================
    // 全树序绕环推进；运行期完全本地记账，平台状态只在冷启动读一次当基线。
    // 主判据 ended（document 捕获阶段监听，切课换 <video> 也不丢）；
    // 兜底：currentTime >= duration-1 且停滞 ≥3 秒。单节重试上限 3，超限跳过并继续。
    const Pusher = {
        _snapshot: [],          // 全树节快照（开工锁一次，之后全程复用）
        _idx: 0,                // 当前所在节（快照序）
        _done: new Set(),       // 本轮已完成节（按 _nodeKey 记账）
        _learned: new Set(),    // 冷启动基线：平台已标「(学完)」的节（文案叫「已学」）
        _skipped: new Set(),    // 运行时异常跳过：切课无视频 / 无节点链接，重试超限
        _currentVideo: null,    // 当前 <video>，用于判完成与停滞
        _retry: 0,              // 当前节重试计数（断流/无视频重播）
        _finished: false,       // 收工锁：置 true 后不再推进
        _started: false,        // 启动锁：防止开关/路由重复触发导致 ended 监听双挂
        _stallTimer: null,      // 停滞兜底轮询句柄
        _statusEl: null,        // 面板「推进状态」只读行

        // 入口：等课程树就绪（轮询，≤10s）→ 锁快照 → 冷启动基线 → 起手第一节
        start: async function() {
            if (location.pathname !== '/students/courseDetail') return;
            if (this._finished || this._started) return;
            this._started = true;
            this._statusEl = document.getElementById('pusher-status');
            let ready = false;
            for (let i = 0; i < 120; i++) {
                if (document.querySelector('.ant-tree') && VideoController._selectedNode()) { ready = true; break; }
                await utils.wait(500);
            }
            if (!ready) { this._started = false; utils.log('Pusher：等待课程树就绪超时（60s），未启动'); return; }
            // 等章节展开稳定：连续 3 次（≈1.5s）li 数量不再变化，才算整棵树长完（服务器慢，给到 90s）
            let lastCount = -1, stable = 0;
            for (let i = 0; i < 180; i++) {
                const n = document.querySelectorAll('.ant-tree li').length;
                if (n === lastCount && n > 0) { stable++; if (stable >= 3) break; } else { stable = 0; }
                lastCount = n;
                await utils.wait(500);
            }
            // 锁快照（_getAllLessons 已含去重）；只留叶子节，章节节点带子 ul 要剔掉，否则会去点章节
            this._snapshot = VideoController._getAllLessons().filter((li) => !li.querySelector(':scope > ul'));
            if (!this._snapshot.length) { this._started = false; utils.log('Pusher：课程树为空，未启动'); return; }
            // 冷启动基线：只读一次平台 (学完) 标记，已学完的节直接跳过；无标记则不报错
            this._snapshot.forEach((li) => {
                if ((li.textContent || '').includes('(学完)')) this._learned.add(VideoController._nodeKey(li));
            });
            // 绑 ended（document 捕获阶段，切课换 <video> 元素也不丢）
            document.addEventListener('ended', (e) => this.onEnded(e), true);
            // 起手 = 快照里第一个未完成的节
            this._idx = this._firstPending();
            if (this._idx === -1) { this.finish(); return; }
            this._retry = 0;
            await this._gotoCurrent();
        },

        // 第一个既未完成也未跳过的节；全部处理完返回 -1
        _firstPending: function() {
            for (let i = 0; i < this._snapshot.length; i++) {
                const k = VideoController._nodeKey(this._snapshot[i]);
                if (!this._done.has(k) && !this._learned.has(k) && !this._skipped.has(k)) return i;
            }
            return -1;
        },

        // 切到当前 _idx 指向的节；视频出现后起播并开始判完成
        _gotoCurrent: async function() {
            if (location.pathname !== '/students/courseDetail') return;
            if (this._finished) return;
            const li = this._snapshot[this._idx];
            if (!li) { this.finish(); return; }
            const link = li.querySelector('.ant-tree-node-content-wrapper');
            if (!link) { utils.log(`Pusher：第 ${this._idx + 1} 节无节点链接，跳过`); this._markSkipAndAdvance(); return; }
            const title = link.getAttribute('title') || link.textContent || '未知课程';
            // 记下切换前的视频源：切课后 <video> 元素常被 React 复用，只判断「元素存在」会抢到旧片，
            // play() 立刻被新源替换打断，结果新片加载完停在 paused（实测 2026-11-05 20:00）。
            const prevVideo = document.querySelector('video');
            const prevSrc = prevVideo ? (prevVideo.currentSrc || prevVideo.src || '') : '';
            link.click();
            utils.log(`Pusher：切换第 ${this._idx + 1}/${this._snapshot.length} 节：${title}`);
            this._updateStatus();
            // 等新片就绪：源已换 且 能读元数据（readyState>=1）。课程服务器拉流慢，给到 60s。
            // ⚠️ 只判「源变了」会在两个场景空转满 60s（2026-11-05 20:21 新账号实测）：
            //    ① 刷新后平台已把本节片挂进播放器但没播（paused / ct=0 / readyState=4），点的还是同一节；
            //    ② 同一节重进。
            //    这时源永远不会变 ⇒ 加一条「选中项已经落到目标节」的快速通道：树选中项的书名对上了就走。
            const nameOf = (s) => { const m = String(s || '').match(/《([^》]+)》/); return m ? m[1] : ''; };
            const targetName = nameOf(title);
            let video = null;
            for (let i = 0; i < 120; i++) {
                const v = document.querySelector('video');
                const sel = VideoController._selectedNode();
                const selName = sel ? nameOf(sel.textContent) : '';
                if (v) {
                    const src = v.currentSrc || v.src || '';
                    const srcReady = src && (!prevSrc || src !== prevSrc) && v.readyState >= 1;
                    const selReady = !!targetName && selName === targetName && v.readyState >= 1;
                    if (srcReady || selReady) { video = v; break; }
                }
                // 点了没反应（树刚渲染还没挂事件）：每 2 秒补点一次，直到选中项落到目标节
                if (i > 0 && i % 4 === 0 && selName !== targetName) link.click();
                await utils.wait(500);
            }
            if (!video) video = document.querySelector('video');
            if (!video) {
                // 切过去没视频：重播计数 +1，超限标记跳过继续
                this._retry++;
                if (this._retry >= 3) { utils.log(`Pusher：第 ${this._idx + 1} 节切课无视频，已跳过`); this._markSkipAndAdvance(); return; }
                await this._gotoCurrent();
                return;
            }
            this._currentVideo = video;
            this._startPlayback(video);
            this._startStallWatch();
        },

        // 起播：先正常 play，被自动播放策略拒就静音再试。
        // 再挂事件兜底 —— 后台标签页 setInterval 会被节流到 1 次/分钟，靠定时器拉起等于没拉。
        _startPlayback: function(v) {
            if (location.pathname !== '/students/courseDetail') return;
            const kick = (mute) => {
                if (v.ended || !v.paused) return;
                if (mute) v.muted = true;
                v.playbackRate = currentConfig.videoSpeed;
                v.play().then(() => {
                    if (mute) setTimeout(() => { v.muted = false; }, 1500);
                }).catch(() => {});
            };
            v.playbackRate = currentConfig.videoSpeed;
            v.play().catch(() => kick(true));
            ['loadeddata', 'canplay', 'seeked', 'play'].forEach((ev) => {
                v.addEventListener(ev, () => { if (v.paused) kick(true); });
            });
        },

        // 主依据：视频 ended 事件
        onEnded: function(e) {
            if (location.pathname !== '/students/courseDetail') return;
            if (this._finished) return;
            if (!e.target || e.target.tagName !== 'VIDEO') return;
            this._currentVideo = e.target;
            this._stopStallWatch();
            this._onFinished();
        },

        // 播完兜底：每 2s 轮询，只在「接近末尾却卡住」时判为播完。
        // 中段停滞多半是网络卡，不算完成、也不重播，继续等（bdm 2026-11-05 19:52 定）。
        _startStallWatch: function() {
            this._stopStallWatch();
            let last = -1, stallMs = 0, started = false;
            this._stallTimer = setInterval(() => {
                if (this._finished) return;
                // 切课会换 <video> 元素：每轮都取页面上真正在用的那个，别抓着已卸下的旧节点
                const v = document.querySelector('video');
                if (!v) return;
                this._currentVideo = v;
                if (v.ended) { this.onEnded({ target: v }); return; }
                const dur = v.duration, ct = v.currentTime;
                if (ct > 0.1) started = true;
                if (!started) {
                    // 还没起播：流一到就拉（自动播放策略只放行静音播放，先静音起播再试恢复音量）
                    if (v.paused && v.readyState >= 2) this._startPlayback(v);
                    return;
                }
                if (!(dur && !isNaN(dur) && ct >= dur - 1)) { last = ct; return; }
                if (ct <= last + 0.1) stallMs += 2000; else stallMs = 0;
                if (stallMs >= 3000) this.onEnded({ target: v });   // 末尾停滞 ≥3s ⇒ 判为播完
                last = ct;
            }, 2000);
        },
        _stopStallWatch: function() {
            if (this._stallTimer) { clearInterval(this._stallTimer); this._stallTimer = null; }
        },
        // 本节完成（视频播完）：记账并推进
        _onFinished: function() {
            if (location.pathname !== '/students/courseDetail') return;
            const li = this._snapshot[this._idx];
            if (li) this._done.add(VideoController._nodeKey(li));
            this._retry = 0;
            this.advance();
        },

        // 推进到下一节（快照序绕环）；全部完成则收工
        advance: function() {
            if (location.pathname !== '/students/courseDetail') return;
            if (this._finished) return;
            // 题目不在切节时判：整门课的题由 FullCourseRunner 全课流水线独立处理，
            // 逐节没有独立题组，切换前再等只会给每节多加一次无意义的等待。
            const n = this._snapshot.length;
            if (this._snapshot.every((li) => {
                const k = VideoController._nodeKey(li);
                return this._done.has(k) || this._learned.has(k) || this._skipped.has(k);
            })) { this.finish(); return; }
            // 找下一个未完成且未跳过的节（绕环）
            let next = this._idx;
            for (let i = 0; i < n; i++) {
                const cand = (this._idx + i + 1) % n;
                const k = VideoController._nodeKey(this._snapshot[cand]);
                if (!this._done.has(k) && !this._learned.has(k) && !this._skipped.has(k)) { next = cand; break; }
            }
            this._idx = next;
            this._retry = 0;
            this._gotoCurrent();
        },

        // 标记当前节跳过并继续推进
        _markSkipAndAdvance: function() {
            const li = this._snapshot[this._idx];
            if (li) this._skipped.add(VideoController._nodeKey(li));
            this._retry = 0;
            this.advance();
        },

        // 收工：全屏「全部完成」并停；输出跳过清单
        finish: function() {
            if (this._finished) return;
            this._finished = true;
            this._stopStallWatch();
            const skips = [...this._skipped];
            const learned = this._learned.size;
            if (skips.length) console.log('Pusher 异常跳过清单：', skips);
            utils.showBigNotice('🎉 视频全部完成！',
                `课程树 ${this._snapshot.length} 节已走完（${learned} 节平台已学，已跳过`
                + (skips.length ? `；${skips.length} 节异常跳过` : '') + '），可关闭页面', 'success');
            if (this._statusEl) {
                this._statusEl.textContent = `全部完成：${this._snapshot.length} 节`
                    + `（本轮播完 ${this._done.size} · ${learned} 节平台已学，已跳过`
                    + (skips.length ? ` · ${skips.length} 节异常跳过` : '') + '）';
            }
        },

        // 面板「推进状态」只读行更新
        _updateStatus: function() {
            if (!this._statusEl) this._statusEl = document.getElementById('pusher-status');
            if (!this._statusEl) return;
            const total = this._snapshot.length || 0;
            const learned = this._learned.size;
            const bad = this._skipped.size;
            this._statusEl.textContent = `当前：第 ${this._idx + 1}/${total} 节 · `
                + `${learned} 节平台已学，已跳过`
                + (bad ? ` · ${bad} 节异常跳过` : '');
        }
    };

    function clampVideoSpeed(value) {
        const speed = Number(value);
        return Number.isFinite(speed) ? Math.min(6, Math.max(1, Math.round(speed * 10) / 10)) : 2;
    }

    const VideoController = {
        setSpeed: function(speed) {
            speed = clampVideoSpeed(speed);
            const video = document.querySelector('video') || document.querySelector('#cc_F7B76307B77D90F213358DE27D943A99');
            if (video) { video.playbackRate = speed; utils.log(`⚡ 倍速已切换为 ${speed}x`); }
        },
        initVideoSpeed: function() { setTimeout(() => this.setSpeed(currentConfig.videoSpeed), 1500); },

        // ========== 视频自动播放守卫：暂停拉起 + 倍速纠正（事件监听，全程常开） ==========
        // 监听绑在 document 捕获阶段，切课换 <video> 元素也不会丢。
        _onPause: null,
        _onRate: null,
        startNoPauseGuard: function() {
            this.stopNoPauseGuard();
            // 暂停拉起：自然播完时会先触发 pause，需跳过以免死循环重播
            this._onPause = (e) => {
                if (e.target.tagName !== 'VIDEO') return;
                const v = e.target;
                const dur = v.duration;
                if (v.ended) return;
                // 自然播完前平台也会先 pause：duration 已知且已到末尾则不拉起。
                // duration 为 NaN/0（换源瞬间）时不能参与比较，否则 0 >= -0.5 恒成立，新片永远起不来。
                if (Number.isFinite(dur) && dur > 1 && v.currentTime >= dur - 0.5) return;
                v.play().catch(() => {
                    // 无用户手势时被自动播放策略拒：静音再试
                    v.muted = true;
                    v.play().then(() => setTimeout(() => { v.muted = false; }, 1500)).catch(() => {});
                });
            };
            // 倍速纠正：平台改动播放倍速时写回目标值，已是目标值则跳过避免无意义写入
            this._onRate = (e) => {
                if (e.target.tagName !== 'VIDEO') return;
                const v = e.target;
                const target = currentConfig.videoSpeed;
                if (Math.abs(v.playbackRate - target) >= 1e-6) v.playbackRate = target;
            };
            document.addEventListener('pause', this._onPause, true);
            document.addEventListener('ratechange', this._onRate, true);
        },
        stopNoPauseGuard: function() {
            if (this._onPause) { document.removeEventListener('pause', this._onPause, true); this._onPause = null; }
            if (this._onRate) { document.removeEventListener('ratechange', this._onRate, true); this._onRate = null; }
        },

        // ========== 视频自动播放与切换（集成自实安课堂脚本） ==========
        // ⚠️ 课程树是三层：根「机电类」→ 章节 → 节(课)。
        // 旧实现用 `.ant-tree-child-tree li` 取"课程列表"，实际拿到的是章节与已展开章节的节
        // 混在一起的扁平表，导致章末判断要等到整棵树最后一个节点才成立 ——
        // 表现为刷完一章还继续切了两门课。现在一律以「选中项所在章节的节列表」为准，
        // 跨章节/全树由 expandChapters（展开课程树）开关决定。
        _allDone: false,        // 收工锁：置 true 后不再响应视频结束事件
        _reviewRunning: false,  // 【2.8.5】复习检测重入锁
        _depthOf: function(li) {
            let d = 0, n = li;
            while (n && n.tagName === 'LI') {
                d++;
                const ul = n.parentElement;
                n = ul && ul.closest('li');
            }
            return d;
        },
        // 当前选中的节点：取最深的 `.ant-tree-node-content-wrapper.ant-tree-node-selected`
        // （内容层类最准；li 级的 ant-tree-treenode-selected 会把父节点也算上）
        _selectedNode: function() {
            const wrappers = [...document.querySelectorAll('.ant-tree .ant-tree-node-content-wrapper.ant-tree-node-selected')];
            let best = null, bestDepth = -1;
            wrappers.forEach((w) => {
                const li = w.closest('li');
                if (!li) return;
                const d = this._depthOf(li);
                if (d > bestDepth) { bestDepth = d; best = li; }
            });
            if (best) return best;
            const fallback = [...document.querySelectorAll('.ant-tree li')].filter(x => x.classList.contains('ant-tree-treenode-selected'));
            if (!fallback.length) return null;
            return fallback.reduce((a, b) => (this._depthOf(a) >= this._depthOf(b) ? a : b));
        },
        // 某个 li 的直接子 li（antd 的子节点容器是 li 内的 ul）
        _childLIs: function(li) {
            if (!li) return [];
            let ul = li.querySelector(':scope > ul');
            if (!ul) {
                const cand = li.querySelector('ul');
                if (cand && cand.closest('li') === li) ul = cand;
            }
            return ul ? [...ul.children].filter(el => el.tagName === 'LI') : [];
        },
        // 节点所属章节（节 → 章节 li）；本身就是章节时返回 null
        _chapterOf: function(node) {
            const ul = node && node.parentElement;
            const ch = ul && ul.tagName === 'UL' ? ul.parentElement.closest('li') : null;
            return ch || null;
        },
        // 【2.8.5】节点去重键 = 章节名|节名
        //   平台偶发同一门课下发两条同 key 记录（如 key=1818554495171211265 的 JCYQ05），
        //   渲染成两个 li、都被打上 -selected；getNextCourse 取 indexOf(第一个)+1
        //   正好指到第二个重复节点 ⇒ 原地重播同一视频，永远不前进。
        //   带章节名是为了不误杀「不同章里同名的小节」。
        _nodeKey: function(li) {
            if (!li) return '';
            const read = (n) => {
                if (!n) return '';
                const t = n.querySelector('.ant-tree-title') || n.querySelector('.ant-tree-node-content-wrapper') || n;
                return (t.textContent || '').replace(/\s+/g, ' ').trim();
            };
            const self = read(li);
            const ch = this._chapterOf(li);
            const chName = ch ? read(ch) : '';
            return chName ? chName + '|' + self : self;
        },
        // 【2.8.5】同名同章只保留第一个
        _dedupNodes: function(list) {
            const seen = new Set();
            return list.filter((li) => {
                const k = this._nodeKey(li);
                if (!k) return true;
                if (seen.has(k)) return false;
                seen.add(k);
                return true;
            });
        },
        // 当前章节的节列表（只取直接子 li，绝不把章节/根节点混进来）
        _getChapterLessons: function(node) {
            const cur = node || this._selectedNode();
            if (!cur) return [];
            const ch = this._chapterOf(cur);
            if (ch) return this._dedupNodes(this._childLIs(ch));
            const kids = this._childLIs(cur);
            return kids.length ? this._dedupNodes(kids) : [cur];
        },
        // 所有已展开章节的节
        // 【2.8.3】顶层 li 有两种形态，必须都认：
        //   myCourse 页   ：唯一根「机电类」，它下面才是 13 个章；
        //   课程学习页     ：没有根，13 个章本身就是顶层 li。
        // 旧写法把「第一个顶层 li」一律当根，于是课程学习页只拿到第 1 章的 6 节
        // （实测全树 121 节），「展开课程树」口径下复习模式走完第一章就报全部完成。
        _getAllLessons: function() {
            const tree = document.querySelector('.ant-tree');
            if (!tree) return [];
            const tops = [...tree.children].filter((el) => el.tagName === 'LI');
            if (!tops.length) return [];
            // 判据：顶层只有一个 li、且它的孩子自己还有孩子 ⇒ 它是根，要再往下一层取章
            const isRoot = tops.length === 1 && this._childLIs(tops[0]).some((n) => this._childLIs(n).length > 0);
            const chapters = isRoot ? this._childLIs(tops[0]) : tops;
            const out = [];
            chapters.forEach((ch) => {
                const kids = this._childLIs(ch);
                if (kids.length) out.push(...kids);
                else out.push(ch);      // 章节未展开：以章节自身占位，点击它会展开
            });
            return this._dedupNodes(out);
        },
        // 兼容旧调用
        _getChildCourses: function() {
            return this._getAllLessons();
        },
        getCurrentCourseIndex: function() {
            const cur = this._selectedNode();
            if (!cur) return -1;
            return this._getChapterLessons(cur).indexOf(cur);
        },
        // 当前范围内的"下一门课"：范围由「展开课程树」开关决定
        //   开 → 全树，绕满一圈回到自己 = 全部完成；
        //   关 → 只在本章内走，章末返回 null = 本章刷完，该收工。
        getNextCourse: function() {
            const cur = this._selectedNode();
            if (!cur) return null;
            const curKey = this._nodeKey(cur);          // 【2.8.5】去重后当前节点可能是被丢弃的那个，按名兜底定位
            if (currentConfig.expandChapters) {
                const all = this._getAllLessons();
                let idx = all.indexOf(cur);
                if (idx === -1 && curKey) idx = all.findIndex((li) => this._nodeKey(li) === curKey);
                if (idx === -1 || all.length < 2) return null;
                return all[(idx + 1) % all.length];
            }
            const lessons = this._getChapterLessons(cur);
            let idx = lessons.indexOf(cur);
            if (idx === -1 && curKey) idx = lessons.findIndex((li) => this._nodeKey(li) === curKey);
            if (idx === -1 || idx >= lessons.length - 1) return null;
            return lessons[idx + 1];
        },
        // 复习模式收工提示：范围口径同 getNextCourse（关=只刷当前章节）
        _notifyReviewDone: function() {
            if (!currentConfig.expandChapters) {
                this._allDone = true;   // 只刷本章：上收工锁，视频再结束也不自动切
                const n = this._getChapterLessons().length;
                Logger.milestone(`复习模式: 本章 ${n} 节已完成 ✅`);
                utils.showBigNotice('🎉 当前章节已刷完！', `本章 ${n} 节均已学完、无错题、题目答满；展开课程树可继续复习其他章节`, 'success');
                return;
            }
            const all = this._getAllLessons();
            Logger.milestone('复习模式: 全部完成 ✅');
            utils.showBigNotice('🎉 复习模式：全部完成！', `课程树 ${all.length} 节均已学完、无错题、题目答满，可关闭页面`, 'success');
        },
        // 切到指定节：点标题 → 等视频 → 设倍速并起播 → 绑结束监听
        _gotoNode: async function(li) {
            if (!li) return false;
            const link = li.querySelector('.ant-tree-node-content-wrapper');
            if (!link) return false;
            const title = link.getAttribute('title') || link.textContent || '未知课程';
            if (currentConfig.reviewMode) VideoApiAnswer.clearReviewCourse();
            link.click();
            utils.log(`切换到课程：${title}`);
            await utils.wait(currentConfig.videoLoadDelay);
            if (currentConfig.reviewMode) { await this.reviewCheck(); return true; }
            const video = document.querySelector('video');
            if (video) {
                video.playbackRate = currentConfig.videoSpeed;
                setTimeout(() => {
                    video.play().then(() => utils.log('视频开始自动播放')).catch(() => video.click());
                }, 500);
                this.attachVideoEndListener(video);
            }
            return true;
        },
        // 下一章节的第一节（章节未展开时先点开）；没有下一章节返回 false
        _gotoNextChapterFirst: async function(chapterLi) {
            if (!chapterLi) return false;
            let ch = chapterLi.nextElementSibling;
            while (ch && ch.tagName !== 'LI') ch = ch.nextElementSibling;
            if (!ch) return false;
            let kids = this._childLIs(ch);
            if (!kids.length) {
                // 未展开：点章节把它展开（switcher 更稳，不触发"选中章节"）
                const sw = ch.querySelector('.ant-tree-switcher');
                (sw || ch.querySelector('.ant-tree-node-content-wrapper')).click();
                await utils.wait(Math.max(currentConfig.chapterExpandDelay, 800));
                kids = this._childLIs(ch);
            }
            if (!kids.length) {
                // 章节下确实没有节 → 当作该章已完成，继续往后找
                return this._gotoNextChapterFirst(ch);
            }
            return this._gotoNode(kids[0]);
        },
        // 复习模式：循环检测当前课程的判断条件（学完+无错+全答），
        // 满足则切到下一门继续检测（每切一次树顶统计实时刷新，无预判），
        // 不满足则停留当前课开始复习；绕满一圈则全部完成
        reviewCheck: async function() {
            if (!currentConfig.reviewMode) return;
            // 【2.8.5】防重入：站内切课程时会由 URL 监听再触发一次，和 _gotoNode 内的调用叠加
            // 会跑出两条循环、连点两下树节点，表现为乱跳课。
            if (this._reviewRunning) return;
            this._reviewRunning = true;
            VideoApiAnswer.clearReviewCourse();
            try {
                // 【2.8.5】首屏重载后课程树往往还没渲染完：旧逻辑固定等 800ms 就取列表，
                // 实测选中项要 3.7~4.9s 才出现 ⇒ 每轮都拿到空列表并直接 return，
                // 于是 reviewCourseId 永远为空，视频题整条链路静默死掉。
                // 现在改成「轮询到拿到选中项 + 非空列表」，最多等 10 秒。
                let scope = [];
                for (let attempt = 0; attempt < 20; attempt++) {
                    if (!currentConfig.reviewMode) return;
                    const sel = this._selectedNode();
                    if (sel) {
                        scope = currentConfig.expandChapters ? this._getAllLessons() : this._getChapterLessons(sel);
                        if (scope.length > 0) break;
                    }
                    await utils.wait(500);
                }
                const total = scope.length;
                if (total === 0) { utils.log('复习模式：等待课程树超时，仍未获取到课程列表'); return; }

                for (let step = 0; step < total; step++) {
                    // 中途关闭复习模式 → 立即停止跳过/切换
                    if (!currentConfig.reviewMode) {
                        utils.log('复习模式已关闭，停止跳过');
                        return;
                    }
                    const current = this._selectedNode();
                    const courseName = (current && current.textContent.replace(/\s+/g, ' ').trim().substring(0, 20)) || '未知课程';
                    const isLearned = !!(current && current.textContent.includes('(学完)'));
                    // 树顶统计实时跟随当前选中课程，每切换一次就刷新一次
                    const stat = ReviewCollector.getCurrentChapterStatus();
                    const done = isLearned && (stat.wrong === 0) && (stat.answered === stat.totalQ) && (stat.totalQ > 0);
                    const onlyQuestionRequirements = isLearned && stat.totalQ > 0
                        && (stat.wrong > 0 || stat.answered !== stat.totalQ);

                    if (!done) {
                        // 当前课程需复习 → 停留，开始播放；并具体说明不满足的原因
                        const reasons = [];
                        if (!isLearned) reasons.push('未学完');
                        if (stat.wrong > 0) reasons.push(`答错 ${stat.wrong} 题`);
                        if (stat.answered !== stat.totalQ) reasons.push(`未答完（${stat.answered}/${stat.totalQ}）`);
                        if (stat.totalQ === 0) reasons.push('统计读取异常（总题数=0）');
                        const reasonText = reasons.length ? `（${reasons.join(' · ')}）` : '';
                        const msg = `📖 当前课程需复习，停留开始复习 ${reasonText}`;
                        Logger.milestone(`复习模式：${msg}｜${courseName}`);
                        utils.showMessage(msg, 'warning');
                        VideoApiAnswer.startReviewCourse(onlyQuestionRequirements);
                        const video = document.querySelector('video');
                        if (video) {
                            video.playbackRate = currentConfig.videoSpeed;
                            video.play().then(() => utils.log('复习视频开始自动播放')).catch(() => video.click());
                            this.attachVideoEndListener(video);
                        }
                        return;
                    }

                    // 当前课程已满足条件 → 跳过，切到下一门继续检测
                    const msg = `✅ 当前课程已满足条件（已学完 · 无错题 · 已答 ${stat.answered}/${stat.totalQ}）→ 跳到下一节`;
                    Logger.milestone(`复习模式：${msg}｜${courseName}`);
                    utils.showMessage(msg, 'success');

                    const next = this.getNextCourse();
                    if (!next || next === current) {
                        // 只刷本章：章末 → 全屏提示并停；全树：绕满一圈 → 全部完成
                        this._notifyReviewDone();
                        return;
                    }
                    const courseLink = next.querySelector('.ant-tree-node-content-wrapper');
                    if (courseLink) courseLink.click();
                    await utils.wait(currentConfig.videoLoadDelay);
                }
                this._notifyReviewDone();
            } catch (err) { utils.log('❌ 复习模式检测失败：', err); }
            finally { this._reviewRunning = false; }
        },
        switchToNextCourse: async function(force) {
            if (!currentConfig.autoSwitchVideo && !force) return;
            if (this._allDone) { utils.log('已全部完成，忽略本次切换'); return; }

            const cur = this._selectedNode();
            if (!cur) { utils.log('未定位到当前课程，停止切换'); return; }
            const lessons = this._getChapterLessons(cur);
            const idx = lessons.indexOf(cur);
            if (idx === -1) { utils.log('当前节点不在本章节课程列表内，停止切换'); return; }

            // ① 本章还有下一节 → 直接切
            if (idx < lessons.length - 1) {
                await this._gotoNode(lessons[idx + 1]);
                return;
            }

            // ② 本章最后一节播完：只刷当前章节时，这里就是终点
            if (!currentConfig.expandChapters) {
                this._allDone = true;
                utils.log(`🎉 本章 ${lessons.length} 节已走完，停止自动切换`);
                utils.showBigNotice('🎉 当前章节已刷完！', `本章 ${lessons.length} 节已全部播完，可展开其他章节继续刷（多窗口并行刷课）`, 'success');
                return;
            }

            // ③ 展开全部章节 → 接下一章第一节；没有下一章即为整棵树走完
            const chapterLi = this._chapterOf(cur);
            const moved = await this._gotoNextChapterFirst(chapterLi);
            if (!moved) {
                const all = this._getAllLessons();
                this._allDone = true;
                utils.log(`🎉 课程树 ${all.length} 节已走完，停止自动切换`);
                utils.showBigNotice('🎉 全部课程已刷完！', `课程树 ${all.length} 节已全部播完，可关闭页面`, 'success');
            }
        },
        attachVideoEndListener: function(video) {
            if (!video || videoEndListenerAttached) return;
            videoEndListenerAttached = true;
            video.addEventListener('ended', () => {
                utils.log('当前视频播放完成，准备切换下一个');
                videoEndListenerAttached = false;
                VideoController.switchToNextCourse();
            }, { once: true });
        },
        initAutoPlay: async function() {
            if (!currentConfig.autoPlayVideo) return;
            this._allDone = false;   // 重新开跑：清掉上一次的"全部完成"锁
            try {
                // 复习模式：打开时检测一次判断条件，满足则直接切换，否则停留当前课开始复习
                if (currentConfig.reviewMode) {
                    await this.reviewCheck();
                    return;
                }
                const video = document.querySelector('video');
                if (video) {
                    video.playbackRate = currentConfig.videoSpeed;
                    video.play().then(() => utils.log('初始视频开始自动播放')).catch(() => video.click());
                    this.attachVideoEndListener(video);
                    utils.log('📹 视频自动播放/切换功能初始化完成');
                }
            } catch (err) { utils.log('❌ 视频功能初始化失败：', err); }
        }
    };

    // ============================ 章节自动展开模块 ============================
    const ChapterExpander = {
        PARENT_SELECTOR: '.ant-tree > .ant-tree-treenode-switcher-close',
        SWITCHER_SELECTOR: '.ant-tree-switcher',
        PROCESSED_CLASS: 'expanded-by-script',

        expandParentNodes: async function() {
            if (location.pathname !== '/students/courseDetail' || !currentConfig.expandChapters || chapterExpandPending) return;
            chapterExpandPending = true;
            try {
                await utils.wait(800); // 等待页面渲染
                if (location.pathname !== '/students/courseDetail' || !currentConfig.expandChapters) return;
                const parentNodes = document.querySelectorAll(this.PARENT_SELECTOR);
                if (parentNodes.length === 0) { utils.log('📌 无未展开的一级父章节'); return; }

                for (let node of parentNodes) {
                    if (location.pathname !== '/students/courseDetail' || !currentConfig.expandChapters) break;
                    if (node.classList.contains(this.PROCESSED_CLASS)) continue;
                    const switcher = node.querySelector(this.SWITCHER_SELECTOR);
                    if (switcher && !node.classList.contains('ant-tree-treenode-switcher-open')) {
                        switcher.click();
                        node.classList.add(this.PROCESSED_CLASS);
                        const chapterName = node.querySelector('.ant-tree-title')?.textContent || '未知父章节';
                        utils.log(`✅ 展开一级父章节：${chapterName}`);
                        await utils.wait(currentConfig.chapterExpandDelay);
                    }
                }
                utils.log('🎉 所有一级父章节已展开完成');
            } catch (error) { utils.log('❌ 父章节展开失败：', error.message); }
            finally { chapterExpandPending = false; }
        },

        startChapterObserver: function() {
            if (chapterObserver || location.pathname !== '/students/courseDetail' || !currentConfig.expandChapters) return;
            chapterObserver = new MutationObserver(() => {
                if (location.pathname !== '/students/courseDetail' || !currentConfig.expandChapters) return;
                ChapterExpander.expandParentNodes();
            });
            chapterObserver.observe(document.body, { childList: true, subtree: true });
        },

        stopChapterObserver: function() {
            if (chapterObserver) { chapterObserver.disconnect(); chapterObserver = null; }
        }
    };

    // ============================ 复习模式：错题采集 + 智能跳过 ============================
    // 错题弹窗题干前缀：`(单选题)` `(多选题)` `(判断题)`。学习页接口下发的 stem 不带这个前缀，
    // 两边不统一就会在题库里算出不同 key（精确匹配永远落空，只能靠模糊兜、短题会掉）。
    const TYPE_PREFIX_RE = /^[（(]\s*(?:单选|多选|判断|填空|简答|不定项)题\s*[）)]\s*/;
    const CollectTrip = {
        key: 'ls3CollectTrip',
        busy: false,
        read: function() {
            try { return JSON.parse(sessionStorage.getItem(this.key) || 'null'); } catch (e) { return null; }
        },
        save: function(state) { sessionStorage.setItem(this.key, JSON.stringify(state)); },
        start: function() {
            if (this.busy || FullCourseRunner._running) { utils.showMessage('请先停止当前答题或等待采集完成', 'warning'); return; }
            if (!AuthService.ensureReady().ok) { utils.showMessage('激活卡密可用', 'warning'); return; }
            const video = location.pathname === '/students/courseDetail';
            if (!video) { utils.showMessage('请在视频学习页点击「采集并重答错题」', 'warning'); return; }
            this.save({ account: AuthService.getCurrentAccountId(), from: video ? location.pathname + location.search : '', phase: 'ready' });
            if (video) {
                const link = [...document.querySelectorAll('a')].find(a => a.textContent.trim() === '我的课程');
                if (link) link.click(); else location.assign('/students/myCourse');
            } else this.resume();
        },
        resume: async function() {
            const state = this.read();
            if (!state || this.busy) return;
            if (state.account !== AuthService.getCurrentAccountId()) { sessionStorage.removeItem(this.key); return; }
            if (state.phase === 'done' && location.pathname === '/students/courseDetail') {
                sessionStorage.removeItem(this.key);
                if (!state.count) { utils.showMessage('未发现错题，无需重答', 'info'); return; }
                this.busy = true;
                const previousMode = currentConfig.reanswerOnly;
                try {
                    currentConfig.reanswerOnly = true;
                    utils.showMessage(`采集完成：${state.count} 道，自动开始重答错题`, 'success', 8000);
                    Logger.milestone(`已返回视频学习页：采集 ${state.count} 道，自动重答错题`);
                    await FullCourseRunner.start('manual');
                } finally {
                    currentConfig.reanswerOnly = previousMode;
                    this.busy = false;
                }
                return;
            }
            if (location.pathname !== '/students/myCourse' || state.phase !== 'ready') return;
            this.busy = true;
            state.phase = 'collecting'; this.save(state);
            try {
                let cards = [], signature = '', stable = 0;
                for (let i = 0; i < 50; i++) {
                    cards = ReviewCollector.scanChapterCards();
                    const next = JSON.stringify(cards.map(c => [c.chapter, c.total, c.totalQ, c.answered, c.wrong]));
                    stable = cards.length && next === signature ? stable + 1 : 0;
                    signature = next;
                    if (stable >= 3 && i >= 6) break;
                    await utils.wait(300);
                }
                if (!cards.length || stable < 3) throw new Error('默认树顶的章节统计尚未加载稳定，请检查页面后重新点击采集');
                const count = await ReviewCollector.collectAll();
                if (!ReviewCollector.completed) throw new Error('尚未确认采集完成');
                if (!count && state.from) throw new Error('当前未发现错题，已停留采集页，请核对平台统计是否更新');
                state.count = count || 0; state.phase = 'done'; this.save(state);
                if (state.from) history.back();
                else { sessionStorage.removeItem(this.key); utils.showMessage(`采集完成：${state.count} 道`, 'success'); }
            } catch (e) {
                state.phase = 'failed'; this.save(state);
                Logger.add('error', `采集失败：${e.message}`);
                utils.showMessage(`采集失败：${e.message}，已停留当前页`, 'error', 8000);
            } finally { this.busy = false; }
        }
    };

    const ReviewCollector = {
        completed: false,
        // 解析 myCourse 页面章节数据（真实DOM：div.right > div.title + p 统计）
        scanChapterCards: function() {
            const cards = [];
            const rightDivs = document.querySelectorAll('div.right');
            for (const div of rightDivs) {
                const titleEl = div.querySelector('.title');
                if (!titleEl) continue;
                const chapter = titleEl.textContent.trim();
                let done = 0, total = 0, answered = 0, totalQ = 0, wrong = 0;
                const ps = div.querySelectorAll('p');
                if (![...ps].some(p => /答错题数\s*[：:]\s*\d+/.test(p.textContent))) continue;
                for (const p of ps) {
                    const t = p.textContent.trim();
                    const doneMatch = t.match(/已完成\/总课程数[：:](\d+)\/(\d+)/);
                    if (doneMatch) { done = parseInt(doneMatch[1]); total = parseInt(doneMatch[2]); continue; }
                    const qMatch = t.match(/已答题\/总习题数[：:](\d+)\/(\d+)/);
                    if (qMatch) { answered = parseInt(qMatch[1]); totalQ = parseInt(qMatch[2]); continue; }
                    const wMatch = t.match(/答错题数\s*[：:]\s*(\d+)/);
                    if (wMatch) wrong = parseInt(wMatch[1]);
                }
                cards.push({ chapter, done, total, answered, totalQ, wrong, element: div });
            }
            return cards;
        },

        // 判断章节是否已完成
        isChapterDone: function(card) {
            return card.done === card.total && card.answered === card.totalQ && card.wrong === 0;
        },

        // 采集单个章节的错题正确答案（点击卡片内"查看"→ 弹窗逐题抓取）
        collectChapterAnswers: async function(card) {
            const answers = {};
            // 卡片内找 <a>查看</a>
            const viewLink = card.element.querySelector('a');
            if (!viewLink || viewLink.textContent.trim() !== '查看') {
                utils.log('章节无查看链接:', card.chapter);
                return answers;
            }

            // 确保没有残留弹窗遮挡
            const existingModal = document.querySelector('.ant-modal-wrap');
            if (existingModal) {
                const closeBtn = existingModal.querySelector('.ant-modal-close');
                if (closeBtn) closeBtn.click();
                await utils.wait(400);
            }

            viewLink.click();
            await utils.wait(1000);

            const modal = document.querySelector('.ant-modal-wrap');
            if (!modal || !modal.textContent.includes('错题详情')) {
                utils.log('错题弹窗未打开:', card.chapter);
                return answers;
            }

            // 总题数：只认分页标题「第X题/共N题」，不要扫整个弹窗正文 ——
            // 题干里出现「共3题」这类字样会把页数判错。
            let maxPages = 1;
            const pageTitleEl = modal.querySelector('.custom-modal > .title');
            const totalMatch = (pageTitleEl ? pageTitleEl.textContent : '').match(/共(\d+)题/);
            if (totalMatch) maxPages = Math.max(1, parseInt(totalMatch[1]));
            utils.log('采集章节:', card.chapter, '总错题数:', maxPages);

            // 逐题抓取
            for (let i = 0; i < maxPages; i++) {
                // 题干剥掉 `(单选题)` 前缀，并顺手记下题型（1判断 / 2单选 / 3多选，与平台 kind 一致）
                const stemEl = modal.querySelector('span.stem');
                const rawStem = stemEl ? stemEl.textContent.replace(/\s+/g, ' ').trim() : '';
                const kind = /[（(]多选/.test(rawStem) ? '3' : /[（(]判断/.test(rawStem) ? '1' : '2';
                const questionText = rawStem.replace(TYPE_PREFIX_RE, '').trim();

                // 正确答案字母
                let correctLetters = '';
                const answerValueEl = [...modal.querySelectorAll('span')].find(s => s.classList.contains('fw600') && s.classList.contains('blue'));
                if (answerValueEl) correctLetters = answerValueEl.textContent.replace(/\s+/g, '').trim();
                if (!correctLetters) {
                    const answerEl = [...modal.querySelectorAll('span')].find(s => s.textContent.includes('正确答案：'));
                    if (answerEl) correctLetters = answerEl.textContent.replace('正确答案：', '').replace(/\s+/g, '').trim();
                }

                // 解析选项：找到 .option-item 或 A：xxx 元素，建立字母→文本映射
                const optionMap = {};
                const optionEls = [...modal.querySelectorAll('.option-item')];
                if (optionEls.length === 0) {
                    // 兜底：找以 A：开头的元素
                    optionEls.push(...[...modal.querySelectorAll('div, span')].filter(el => {
                        const t = el.textContent.trim();
                        return /^[A-D][：:]/.test(t) && el.querySelectorAll('*').length < 5;
                    }));
                }
                for (const el of optionEls) {
                    const t = el.textContent.replace(/\s+/g, ' ').trim();
                    const m = t.match(/^([A-D])[：:]\s*(.+)/);
                    if (m && m[2]) optionMap[m[1]] = m[2].trim();
                }

                // 字母转实际文本，同时留下列表串与选项表（上报服务端题库要用）
                if (questionText && correctLetters && Object.keys(optionMap).length > 0) {
                    const letters = correctLetters.split(/[,，\s]+/).filter(l => optionMap[l]).sort();
                    const answerTexts = letters.map(l => optionMap[l]);
                    const optionTexts = ['A', 'B', 'C', 'D'].filter(l => optionMap[l]).map(l => optionMap[l]);
                    // 新格式 {a:答案文本[], l:字母串, o:选项文本[], k:题型}；
                    // 2.x 老格式是裸数组（只有 a），读取统一走 parseEntry 兼容。
                    answers[questionText] = JSON.stringify({ a: answerTexts, l: letters.join(''), o: optionTexts, k: kind });
                    utils.log('  ✅', questionText.substring(0, 30) + '...', '→', letters.join('') || '?', answerTexts.join(', '));
                }

                // 点"下一题"（最后一题不点）
                const nextBtn = [...modal.querySelectorAll('button')].find(b => b.textContent.trim() === '下一题');
                if (i < maxPages - 1 && nextBtn && !nextBtn.disabled) {
                    nextBtn.click();
                    await utils.wait(600);
                }
            }

            // 关闭弹窗
            const closeBtn = modal.querySelector('.ant-modal-close');
            if (closeBtn) closeBtn.click();
            await utils.wait(400);

            return answers;
        },

        // 统一读条目：兼容 2.x 裸数组（只有答案文本）与 3.0 对象格式
        // 返回 { a:答案文本[], l:字母串, o:选项文本[], k:题型 }，解析不了返回 null
        parseEntry: function(raw) {
            let v = raw;
            if (typeof v === 'string') {
                try { v = JSON.parse(v); } catch (e) { return null; }
            }
            if (Array.isArray(v)) return { a: v, l: '', o: [], k: '' };
            if (v && typeof v === 'object' && Array.isArray(v.a)) {
                return {
                    a: v.a,
                    l: String(v.l || ''),
                    o: Array.isArray(v.o) ? v.o : [],
                    k: String(v.k || '')
                };
            }
            return null;
        },

        // 统一本地库的键：剥掉题型前缀并折叠空白。
        // 2.x 存的是带 `(单选题)` 前缀的老键，3.0 存裸题干 —— 不统一的话同一道题会
        // 并在两行、旧行带着过期答案一起被喂给 AI。冲突时优先保留带字母串（3.0 格式）的那条。
        normalizeStoreKeys: function(all) {
            const out = {};
            for (const [chapter, qs] of Object.entries(all || {})) {
                if (!qs || typeof qs !== 'object') continue;
                const bucket = {};
                for (const [stem, val] of Object.entries(qs)) {
                    const key = String(stem).replace(TYPE_PREFIX_RE, '').replace(/\s+/g, ' ').trim();
                    if (!key) continue;
                    const prev = bucket[key];
                    if (prev !== undefined) {
                        const pe = this.parseEntry(prev);
                        const ne = this.parseEntry(val);
                        // 已存带字母串的、新来的没有字母串 ⇒ 保留旧的那条
                        if (pe && pe.l && (!ne || !ne.l)) continue;
                    }
                    bucket[key] = val;
                }
                out[chapter] = bucket;
            }
            return out;
        },

        // 总入口：扫描 myCourse → 逐章采集错题 → 存入 GM_setValue → 上报服务端题库
        collectAll: async function() {
            this.completed = false;
            const cards = this.scanChapterCards();
            const errorCards = cards.filter(c => c.wrong > 0);
            if (errorCards.length === 0) {
                utils.showMessage('未发现错题章节', 'info');
                this.completed = true;
                return 0;
            }

            utils.showMessage(`发现 ${errorCards.length} 个错题章节，开始采集...`, 'info');
            const allAnswers = JSON.parse(currentConfig.reviewData);

            for (const card of errorCards) {
                utils.log('采集章节:', card.chapter, '错题数:', card.wrong);
                const answers = await this.collectChapterAnswers(card);
                if (!Object.keys(answers).length) throw new Error(`章节「${card.chapter}」有 ${card.wrong} 道错题，但未采集到答案`);
                if (Object.keys(answers).length > 0) {
                    // 合并：保留已有数据，只补新题
                    const existing = allAnswers[card.chapter] || {};
                    allAnswers[card.chapter] = { ...existing, ...answers };
                    utils.log(`章节 ${card.chapter} 合并完成：原有${Object.keys(existing).length}题 + 新增${Object.keys(answers).length}题`);
                }
            }

            // 存前统一键：顺手把 2.x 带 `(单选题)` 前缀的历史键折成裸题干
            const merged = this.normalizeStoreKeys(allAnswers);
            currentConfig.reviewData = JSON.stringify(merged);
            GM_setValue('reviewData', currentConfig.reviewData);
            const totalQuestions = Object.values(merged).reduce((sum, a) => sum + Object.keys(a).length, 0);

            // ---- 上报服务端题库（corrected，需求 §7.3「纠正是权威」）----
            // 平台错题弹窗里的「正确答案」是权威源，落到服务端后全站复用、永久优先于 AI 答案。
            // 失败一律静默：本地采集结果已经存好，不该因为没网/没卡就报错。
            const synced = await this.reportToServer(merged);
            this.completed = true;
            utils.showMessage(
                `采集完成：${totalQuestions} 道错题正确答案已存储` + (synced ? `，已同步题库 ${synced} 题` : ''),
                'success', 5000);
            // 下一步引导：采集之后不要再全量重答，点「重新答题」只重做这些错题
            setTimeout(() => {
                utils.showMessage(`采集已完成，返回视频学习页后将自动重答这 ${totalQuestions} 道错题`, 'info', 8000);
            }, 1200);
            Logger.milestone(`错题采集完成: ${totalQuestions} 道` + (synced ? `，同步题库 ${synced} 题` : ''));
            ControlPanel.updateReviewDebug();
            return totalQuestions;
        },

        // 把本地采集结果推到 /api/qbank/report；返回成功写入条数（失败返回 0）
        reportToServer: async function(allAnswers) {
            const graphId = String((VideoApiAnswer.graphId || '') || '').trim();
            if (!graphId) { utils.log('题库上报跳过：没有 graphId（先在学习页打开任意一节）'); return 0; }
            if (!currentConfig.cardKey) { utils.log('题库上报跳过：未填写卡密'); return 0; }

            const items = [];
            for (const [chapter, qs] of Object.entries(allAnswers || {})) {
                if (!qs || typeof qs !== 'object') continue;
                for (const [stem, raw] of Object.entries(qs)) {
                    const e = this.parseEntry(raw);
                    // 只有带字母串的条目能上报：服务端题库存的是字母答案（如 "ABCD"），
                    // 2.x 老条目只有文本、没有字母，硬传会把题写坏，宁可不传。
                    if (!e || !e.l || !e.a.length) continue;
                    items.push({
                        stem: stem, options: e.o, answer: e.l,
                        kind: e.k, chapter: chapter
                    });
                }
            }
            if (!items.length) return 0;
            try {
                const res = await AuthService.reportQuestionBank(graphId, items);
                if (res && res.success) {
                    const d = res.data || {};
                    utils.log('题库上报:', JSON.stringify(d));
                    return d.saved || 0;
                }
                utils.log('题库上报失败:', (res && res.code) + ' ' + (res && res.msg));
            } catch (e) {
                utils.log('题库上报异常:', e && e.message);
            }
            return 0;
        },

        // 读取当前章节的完成状态（从 courseDetail 页面）
        getCurrentChapterStatus: function() {
            const stats = { done: false, answered: 0, totalQ: 0, wrong: 0 };
            const tree = document.querySelector('.ant-tree');
            const treeContainer = tree?.parentElement;
            if (treeContainer) {
                const ps = treeContainer.querySelectorAll('p');
                for (const p of ps) {
                    const text = p.textContent;
                    const qMatch = text.match(/总题数[：:]\s*(\d+)/);
                    if (qMatch) stats.totalQ = parseInt(qMatch[1]);
                    const aMatch = text.match(/已答[：:]\s*(\d+)/);
                    if (aMatch) stats.answered = parseInt(aMatch[1]);
                    const wMatch = text.match(/答错[：:]\s*(\d+)/);
                    if (wMatch) stats.wrong = parseInt(wMatch[1]);
                }
            }

            // 检查当前选中课程是否有"(学完)"（必须取最深的选中节点：li 级的
            // ant-tree-treenode-selected 可能命中根节点，其 textContent 含全部子节点）
            const selectedNode = VideoController._selectedNode();
            if (selectedNode && selectedNode.textContent.includes('(学完)')) {
                stats.done = true;
            }

            return stats;
        }
    };

    const ExamWrongCollector = {
        context: null,
        busy: false,
        parseItem: function(stem, optionLines, correct) {
            const options = optionLines.map(line => String(line).trim().match(/^([A-Z])[：:]\s*([\s\S]+)$/)).filter(Boolean)
                .map(m => ({ letter: m[1], text: m[2].trim() }));
            const answer = [...new Set(String(correct).toUpperCase().match(/[A-Z]/g) || [])].sort().join('');
            const kind = /判断题/.test(stem) ? '1' : /多选题/.test(stem) ? '3' : '2';
            if (!stem.trim() || !options.length || !answer || [...answer].some(l => !options.some(o => o.letter === l)) ||
                (kind !== '3' && answer.length !== 1)) return null;
            return { stem: stem.trim(), options, answer, kind };
        },
        install: function() {
            document.addEventListener('click', event => {
                const link = event.target.closest('td a');
                if (!link || !/^(正式考试|模拟考试)$/.test(link.textContent.trim())) return;
                const row = link.closest('tr[data-row-key]');
                if (!row) return;
                VideoApiAnswer.readContext();
                this.context = { key: row.dataset.rowKey, mode: link.textContent.trim(), graphId: 'shared', scored: false };
            }, true);
            const observer = new MutationObserver(() => {
                const ctx = this.context;
                if (!ctx || this.busy) return;
                const score = [...document.querySelectorAll('.ant-modal-confirm')].find(el =>
                    el.getClientRects().length && /提交成功/.test(el.textContent) && /得分/.test(el.textContent));
                if(score){
                    const match=score.textContent.match(/得分[：:]\s*(\d+(?:\.\d+)?)/);
                    if(match && Number(match[1])===100){this.context=null;return;}
                    ctx.scored=true;
                }
                // 等用户关闭成绩框，不遮挡成绩，也不把二次提交确认误认为评分成功。
                if (ctx.scored && !score) {
                    this.context = null;
                    this.collect(ctx).catch(error => Logger.add('warning', '考试错题采集失败：' + error.message));
                }
            });
            observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
        },
        collect: async function(ctx) {
            this.busy = true;
            const overlay = utils.showBigNotice('正在采集错题，进化题库', '需要一点点时间，请稍候，完成后会自动关闭。', 'info', false);
            overlay.style.zIndex = '10000002';
            overlay.setAttribute('role', 'status');
            overlay.setAttribute('aria-live', 'polite');
            try {
                if (!ctx.graphId) throw new Error('缺少本场课程图谱，未上报');
                const rows = [...document.querySelectorAll('tr[data-row-key]')].filter(row => row.dataset.rowKey === ctx.key);
                let target;
                for (const row of rows) {
                    const links = [...row.querySelectorAll('td a')];
                    const start = links.findIndex(a => a.textContent.trim() === ctx.mode);
                    if (start >= 0 && links[start + 1] && links[start + 1].textContent.trim() === '错题集') {
                        target = links[start + 1];
                        if (target.getClientRects().length) break;
                    }
                }
                if (!target) throw new Error('未找到本场' + ctx.mode + '的错题集');
                target.click();
                let drawer;
                for (let i = 0; i < 30; i++) {
                    await utils.wait(500);
                    drawer = [...document.querySelectorAll('.ant-drawer-open')].find(el =>
                        el.querySelector('.ant-drawer-title')?.textContent.trim() === '错题集');
                    if (drawer && !drawer.querySelector('.ant-spin-spinning') &&
                        (drawer.querySelector('.list .stem') || /暂无数据|暂无错题/.test(drawer.textContent))) break;
                    drawer = null;
                }
                if (!drawer) throw new Error('错题集尚未加载完成');
                const items = [...drawer.querySelectorAll('.list')].map(block => {
                    const correct = [...block.querySelectorAll('.option-item')].find(el => /正确答案[：:]/.test(el.textContent));
                    return this.parseItem(block.querySelector('.stem')?.textContent || '',
                        [...block.querySelectorAll('.option-item')].map(el => el.textContent),
                        correct ? correct.textContent.replace(/^[\s\S]*?正确答案[：:]\s*/, '') : '');
                }).filter(Boolean);
                if (!items.length) { Logger.add('info', ctx.mode + '错题集未发现可采集参考答案'); return; }
                const all = JSON.parse(currentConfig.reviewData || '{}');
                const chapter = '考试错题/' + ctx.key + '/' + ctx.mode;
                all[chapter] = all[chapter] || {};
                for (const q of items) all[chapter][q.stem] = JSON.stringify({
                    a: [...q.answer].map(l => q.options.find(o => o.letter === l).text), l: q.answer,
                    o: q.options.map(o => o.text), k: q.kind
                });
                currentConfig.reviewData = JSON.stringify(all);
                GM_setValue('reviewData', currentConfig.reviewData);
                ControlPanel.updateReviewDebug();
                const result = await AuthService.reportQuestionBank(ctx.graphId, items.map(q => ({ ...q, chapter })));
                if (!result || !result.success) throw new Error('参考答案已保存在本地，上报失败：' + (result?.code || '无响应'));
                Logger.milestone(ctx.mode + '错题已采集并同步题库：' + (result.data?.saved || 0) + ' 题');
                utils.showMessage(ctx.mode + '错题已同步题库：' + (result.data?.saved || 0) + ' 题', 'success');
            } finally {
                overlay.remove();
                this.busy = false;
            }
        }
    };

    function init() {
        if (!AuthService.getCurrentAccountId()) { setTimeout(init, 300); return; }
        if (AccountGuard.check()) return;
        // 1. 创建控制面板
        ControlPanel.createPanel();

        // 1.1 教程面板默认展开：进页面自动打开使用教程（用户关掉后本次不再弹出）
        setTimeout(() => {
            try {
                const el = document.getElementById('course-tutorial');
                if (el && el.classList.contains('open')) return;
                if (!document.getElementById('tutorial-toggle-btn')) return;
                CourseTutorial.ensure();
                CourseTutorial.applyAppearance();
                DevPanel.setOpen.call(CourseTutorial, true);
            } catch (e) { Logger.add('warn', '教程面板自动展开失败：' + e.message); }
        }, 1200);
        ControlPanel.updateAuthStatusUI();
        ControlPanel.updateReviewDebug();
        CollectTrip.resume();

        // 1.5. 创建独立开发者面板（默认隐藏）
        DevPanel.create();
        DevPanel.updatePromptPreview();

        // 2. 初始化视频倍速
        VideoController.initVideoSpeed();

        // 考试/答题 boot 类：无条件执行（考试页要用）
        VideoApiAnswer.boot();
        ExamBatchProcessor.boot();
        ExamWrongCollector.install();

        // 3. 进页面直接开跑（开屏模块已整体注释停用，恢复后改回 StartupGate.show()）
        startEngine();
    }

    // 【3.0.0】引擎开跑：把原 init 里"会动视频/课堂"的行为搬到这里，
    // 由启动门「开始刷课」触发；带幂等标记，重复调用不出事。
    function startEngine() {
        if (engineStarted) return;
        engineStarted = true;

        // 视频自动播放守卫：暂停拉起 + 倍速纠正，全程常开
        VideoController.startNoPauseGuard();

        // 3. 自动展开章节
        if (location.pathname === '/students/courseDetail' && currentConfig.expandChapters) {
            ChapterExpander.expandParentNodes();
            ChapterExpander.startChapterObserver();
        }

        // 4. 初始化视频自动播放与切换
        // 【2.8.4】复习模式开着但「视频自动播放」是关的老状态要先纠正：
        // initAutoPlay 是复习检测的唯一入口，开关为 false 时复习永远不启动
        //（历史 GM 里存过 false 的用户，改默认值救不了，只能在这里强制一次）。
        if (currentConfig.reviewMode && !currentConfig.autoPlayVideo) {
            currentConfig.autoPlayVideo = true;
            GM_setValue('autoPlayVideo', true);
            Logger.milestone('检测到复习模式已开启，已自动打开「视频自动播放」');
        }
        if (currentConfig.autoPlayVideo) {
            // 3.0 推进器接管：不再走旧的 initAutoPlay/reviewCheck/switchToNextCourse 自动切课
            setTimeout(() => { if (location.pathname === '/students/courseDetail') Pusher.start(); }, 1500);
        }

        // 4.5 站内切课程（SPA 路由，不整页重载）后重新触发复习检测
        // 【2.8.5】init 只在页面加载时跑一次；在 myCourse → 具体课程、或课程间直接跳转时
        // 若平台走的是前端路由（不刷新），initAutoPlay/reviewCheck 一次都不会再触发，
        // 表现就是「复习模式: 开，但什么都不做」。这里补一个 URL 监听兜住这种切换。
        // 平台路由不一定派发 popstate，所以用 800ms 轮询比对 href 最稳。
        let lastHref = location.href;
        let routeTimer = null;
        const onRouteChange = () => {
            if (AccountGuard.check()) return;
            if (location.href === lastHref) return;
            lastHref = location.href;
            CollectTrip.resume();
            if (location.pathname !== '/students/courseDetail') { ChapterExpander.stopChapterObserver(); return; }
            if (currentConfig.expandChapters) {
                ChapterExpander.expandParentNodes();
                ChapterExpander.startChapterObserver();
            }
            if (!currentConfig.reviewMode || !currentConfig.autoPlayVideo) return;
            clearTimeout(routeTimer);
            routeTimer = setTimeout(() => {
                Logger.milestone('检测到站内切换课程，重新触发复习检测');
                VideoController._allDone = false;
                VideoController.reviewCheck();
            }, 2000);   // 等新页面的课程树渲染开始再检测（reviewCheck 内部还会轮询）
        };
        setInterval(onRouteChange, 800);
        window.addEventListener('popstate', onRouteChange);
        window.addEventListener('hashchange', onRouteChange);

        // 5. 启动答题弹窗监听（3.1.1 起恒启：视频弹窗只关不答，考试弹窗交给批处理）
        ControlPanel.startPopupObserver();
        // 5.1 答题窗口：先建骨架（默认隐藏，题目到了才显示），手动模式类同步
        AnswerWindow.setOn(currentConfig.answerWindowOn);

        // 6. 全局DOM监听：动态内容变化时设倍速（不再挂旧的 ended 切课监听，避免与 Pusher 双推进）
        let videoBindPending = false;
        const globalObserver = new MutationObserver(() => {
            if (videoBindPending) return;
            videoBindPending = true;
            queueMicrotask(() => {
            videoBindPending = false;
            const video = document.querySelector('video');
            if (video && currentConfig.autoPlayVideo) {
                video.playbackRate = currentConfig.videoSpeed;
            }
            });
        });
        globalObserver.observe(document.body, { childList: true, subtree: true });

        // 7. 全课自动答题（3.1.1）：与视频解耦，且不再受任何开关门控 —— 进页面即跑。
        //    延迟 3 秒等课程树渲染完；本轮只在课程详情页生效，拿不到 graphId 会静默跳过；
        //    上轮存货自动续交（见 start 开头的落盘续跑）。
        // 课程答题仅由用户点击启动，不在页面加载时自动取答案或续交存货。

        // DEV 诊断出口：Pusher 关在 IIFE 闭包里，控制台摸不到；排查切课/起播只能靠它。
        // 发布版要删掉这一行。

        console.log(`🚀 ${SCRIPT_INFO.name} v${SCRIPT_INFO.version} 引擎已启动`);
    }


    function startCourseButtonParticles(button) {
        if (!button || button.parentElement.classList.contains('course-particle-wrap')) return;
        const hero = document.createElement('div');
        hero.className = 'course-particle-wrap';
        hero.style.cssText = 'position:relative;width:100%;isolation:isolate';
        button.before(hero); hero.appendChild(button); button.style.width = '100%';
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden','true');
        canvas.style.cssText = 'position:absolute;left:-55px;top:-55px;width:calc(100% + 110px);height:calc(100% + 110px);pointer-events:none;z-index:2';
        hero.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        if (!ctx) { canvas.remove(); return; }
        const particles = [], motion = matchMedia('(prefers-reduced-motion: reduce)');
        let width=0,height=0,last=0,credit=0,frameId=0;
        function resize(){width=button.offsetWidth;height=button.offsetHeight;const d=devicePixelRatio||1;canvas.width=(width+110)*d;canvas.height=(height+110)*d;ctx.setTransform(d,0,0,d,0,0)}
        const observer = new ResizeObserver(resize); observer.observe(button); resize();
        function spawn(){
 const radius=Math.min(12,width/2,height/2),horizontal=width-2*radius,vertical=height-2*radius,arc=Math.PI*radius/2;
 let distance=Math.random()*(2*horizontal+2*vertical+4*arc),x,y,nx,ny;
 for(let side=0;side<4;side++){
  const length=side%2===0?horizontal:vertical;
  if(distance<length){
   if(side===0){x=radius+distance;y=0;nx=0;ny=-1}
   else if(side===1){x=width;y=radius+distance;nx=1;ny=0}
   else if(side===2){x=width-radius-distance;y=height;nx=0;ny=1}
   else{x=0;y=height-radius-distance;nx=-1;ny=0}
   break;
  }
  distance-=length;
  if(distance<arc){
   const angle=-Math.PI/2+side*Math.PI/2+distance/radius;
   nx=Math.cos(angle);ny=Math.sin(angle);
   const cx=side<2?width-radius:radius,cy=side===0||side===3?radius:height-radius;
   x=cx+radius*nx;y=cy+radius*ny;break;
  }
  distance-=arc;
 }
 const speed=(17+Math.random()*24)*1.15,tangent=(Math.random()-.5)*14;
 const shade=Math.random(),color=shade<.5?'#168fff':shade<.7?'#173f82':shade<.92?'#8bd5ff':'#ffffff';
 particles.push({color,x:x+55,y:y+55,vx:nx*speed-ny*tangent,vy:ny*speed+nx*tangent,age:0,life:.7+Math.random()*.65,r:.8+Math.random()*1.5,spark:Math.random()<.13});
}
        function frame(now) {
            if (!button.isConnected) { observer.disconnect(); cancelAnimationFrame(frameId); return; }
            const dt=Math.min((now-last)/1000||0,.04);last=now;
            ctx.clearRect(0,0,width+110,height+110);
            const visible=button.getClientRects().length && getComputedStyle(button).visibility!=='hidden' && document.querySelector('.panel-tab[data-tab="answer"]')?.classList.contains('active');
            if (visible && !document.hidden && !motion.matches && button.dataset.running!=='true') {
                const speedScale=4;
                credit+=dt*75*speedScale;
                while(credit>=1){spawn();credit--}
                for(let i=particles.length-1;i>=0;i--){
                    const p=particles[i];p.age+=dt*speedScale;
                    if(p.age>=p.life){particles.splice(i,1);continue}
                    p.x+=p.vx*dt*speedScale;p.y+=p.vy*dt*speedScale;
                    ctx.globalAlpha=Math.sin(Math.PI*p.age/p.life)*.85;ctx.fillStyle=p.color;ctx.shadowColor='#299dff';ctx.shadowBlur=7;
                    ctx.beginPath();
                    if(p.spark){ctx.moveTo(p.x,p.y-p.r*2.4);ctx.lineTo(p.x+p.r*.7,p.y);ctx.lineTo(p.x,p.y+p.r*2.4);ctx.lineTo(p.x-p.r*.7,p.y);ctx.closePath()}
                    else ctx.arc(p.x,p.y,p.r,0,Math.PI*2);
                    ctx.fill();
                }
                ctx.globalAlpha=1;ctx.shadowBlur=0;
            } else { particles.length=0;credit=0; }
            frameId=requestAnimationFrame(frame);
        }
        frameId=requestAnimationFrame(frame);
    }


    const CourseTutorial = {
        isOpen:false,animation:null,motionEffects:[],_el:null,tab:0,
        clearMotion(panel){DevPanel.clearMotion.call(this,panel);},
        syncUiSubTabs(){},syncActiveTab(){},render(){},
        applyAppearance(){
            if(!this._el)return;
            AnswerWindow.applyAppearance.call(this);
            this._el.classList.toggle('tab-anim',currentConfig.tabAnimEnabled);
        },
        toggle(){this.ensure();this.applyAppearance();DevPanel.setOpen.call(this,!this.isOpen);},
        ensure(){
            if(this._el)return;
            GM_addStyle(`#course-tutorial{display:none;position:fixed;left:max(12px,calc(50vw - 320px));top:60px;width:min(640px,calc(100vw - 24px));max-height:calc(100vh - 84px);z-index:999985;background:#f7faff;color:#243a57;border:1px solid #d5e3f2;border-radius:20px;box-shadow:0 18px 65px #173f8233;box-sizing:border-box;overflow:hidden;font:14px/1.7 system-ui;flex-direction:column;transform-origin:top left}#course-tutorial.open{display:flex}#course-tutorial header{display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid #dce6f2;cursor:grab}#course-tutorial button{cursor:pointer;border:0;border-radius:9px;padding:7px 14px;background:#e5edf7;color:#173f82;font:inherit}#course-tutorial button:focus-visible{outline:2px solid #173f82;outline-offset:2px}#course-tutorial nav{display:flex;gap:10px;padding:14px 20px}#course-tutorial [role=tab][aria-selected=true]{background:#168fff;color:white}#course-tutorial article{overflow:auto;padding:4px 22px 22px;min-height:0;overscroll-behavior:contain}#course-tutorial h2{font-size:21px;line-height:1.5;margin:12px 0}#course-tutorial li{margin:9px 0}#course-tutorial ol{padding-left:22px}#course-tutorial .note{background:#eaf3ff;border-left:3px solid #168fff;padding:10px 14px}#course-tutorial img{display:block;width:min(100%,360px);margin:18px auto 0;border-radius:12px}#course-tutorial .step{color:#168fff;font-weight:700}#course-tutorial.dev-morphing{overflow:hidden;pointer-events:none}#course-tutorial .dev-morph-content{box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden}#course-tutorial .dev-morph-icon{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}`);
            const panel=document.createElement('section');panel.id='course-tutorial';panel.setAttribute('aria-label','使用教程');panel.inert=true;
            panel.innerHTML='<header><strong>使用教程</strong><button class="tutorial-close">收起</button></header><nav role="tablist" aria-label="教程步骤"></nav><article role="tabpanel" id="tutorial-content"></article>';
            document.body.appendChild(panel);this._el=panel;
            GM_addStyle(`#course-tutorial{background:rgba(247,250,255,var(--panel-opacity,1))}#course-tutorial.panel-glass{background:rgba(235,245,255,calc(var(--panel-opacity,1)*.78));backdrop-filter:blur(var(--glass-blur,28px));-webkit-backdrop-filter:blur(var(--glass-blur,28px));transform:perspective(1000px) rotateX(calc(var(--depth-y,0)*-2deg)) rotateY(calc(var(--depth-x,0)*2deg))}#course-tutorial .dev-highlight{position:absolute;inset:0;pointer-events:none;z-index:-1;opacity:0;background:radial-gradient(circle at var(--highlight-x,50%) var(--highlight-y,50%),#ffffff80,transparent 65%)}`);
            const highlight=document.createElement('div');highlight.className='dev-highlight';panel.appendChild(highlight);
            utils.bindPanelDepth(panel);this.applyAppearance();
            const pages=["<div><div class=\"step\">01 / 激活</div><h2>输入卡密，查看余额</h2><ol><li>打开面板的<strong>「授权」</strong>页。</li><li>输入卡密，点击<strong>「激活卡密」</strong>。</li><li>查看激活状态、绑定账号、余额和到期时间。</li></ol><p>点击「查看余额」刷新余额；点击「购买卡密」进入购买入口。</p></div><img src=\"data:image/png;base64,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kpOTnU4JdBqa+Ip9Ph8jZX5+Pt9vWlqay+VSIsGo6KyI3pWXl4dVadq0qQC0YcsMk8XFxXzjkBRzqmJecghEkcow1PQuJYoNJSYm8hdbmp6eLp5UjIMoUmFM6EjC0JgSkQckZeyEpCrmJRgVRSSv10tBSRgag4KkfO/EIpwAKrYlGBVFJAoOZMckHxqbMp60rKxMxbbk7BdFJMwIDHXIIwBjVQyiDKUqtiUlJlFEkutDY1wMonIOiBvVysrK+tWvfrVp06ag+QUFBevXr3/llVcOHz5sz5wzZ873vve97OxsVWvt2rXr/vvvD11/qLZv337dddctX75ciUT1QRKIKMGoUWlpKfwCmsePH//5z38+Y8aM8ePH9+/ff8KECd/61rf++c9/Lly40F4YpK5Zs4aP5OXlAdk1AVq7du3u3btDY5zCwsKNGzcePXq0uFKkk8wYztrefvvtFysFozdv3vynP/3pxQAtWLCAzan6Kfb017/+ddOmTTt16tS5c2f+Mk4wrph3OWKtWrVq27Zt50r16tXrySef5Ihdc801Xbt23bBhg212OLB//vOfu3fvbsYw5h85cuSHP/xhx44dzZo//fRTjm1oG3bu3HnJJZd8+eWXQfPJSGzbtu3aa681H580adK8efPsr4+J/fv3m3cRJwMnif0un33rrbfat2//l7/8JdCO3XjjjQzJNVRdOCB//OMf2WU+e88995hKNzNfffVVDgXNGDZsGOOo39K6desGDBjAzKFDh3744YcU9JQo+hTrQT1nak5OzqFDh+h+dE76bcuWLXv27EmPWrJkyfTp03v06PHee+9x0rMwfcNjiU/BNXr4D37wg7i4OPqDWduBAwfob3QS+kPQhgC0oaR52a9fvyuuuIL0/J49e/7617+2bt26UaNGcHnfvn0DBw6kALp48WK2wlC/devWbt260ZcSEhJUvdVtt932y1/+kv2CFwxLd91110svvcReK+sKxA8++IBBK3D5kpIS89bf/va33/zmNxkZGRwN7Pzs2bPtggbjzcMPP8zhYoI18+5DDz3EwPbtb387JSWlNq1ibAN5fMs0hhwfgyXfBefDVVddBSUZvX7yk5+A6ddee42FX375Zeb/3//9H+cGkWxRUdHq1atHjhzJ18rAwGmjaqePPvqI+Aamp6Wl3XHHHX/4wx8effRRNv3EE0/MnTuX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\" alt=\"实际脚本授权面板：卡密输入、激活、余额和到期时间\">","<div><div class=\"step\">02 / 课程答题</div><h2>点击带粒子的蓝色大按钮</h2><ol><li>进入课程学习页面，打开<strong>「答题」</strong>页。</li><li>点击<strong>「一键完成课程中所有题目」</strong>，脚本依次抓题、答题、提交。</li><li>打开<strong>「显示答题窗口」</strong>，查看抓题、答题、提交进度和日志。</li></ol><p>运行时按钮变为「停止本轮」；需要暂停时点击它。</p><div class=\"note\"><strong>跳过已答：</strong>保持开启，本机脚本此前成功提交并记录的题目会自动跳过。<br><strong>答题后自动提交：</strong>开启后自动提交取得的答案。</div><h2 style=\"font-size:19px;margin-top:22px\">AI答错了？使用“采集并重答错题”！（仅限课程页面）</h2><p>在课程学习页点击<strong>「采集并重答错题」</strong>，脚本进入采集页，采集平台正确答案后返回学习页，自动重答匹配的错题。</p></div><img src=\"data:image/png;base64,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XF4qqqVbF9DiwwysQsEjgVEhIfpiHz29mk4LVTTQM2voYAUJBY8ERtstt9u9bNmy8vLyph9VVVXxJ+HwP51O54YNGyoq/A75mpqagoICPu6Oy+XatWsXZti/f/+mTZuozcLiHo8H2zpw4EBDQwM2xJ8egTfm2YqKinbv3m20p12qra1dvXo1bzy2dcL5semA2XJzc3fs2FFZWdmxBrSigA2hkRs3bjS+OzaHH+jQoUPUNu0ro+fXB68JbaptxfTJHnKe+DcR6iaJ3Gi7Bfa98847d999d8ADjaHt27evWrXqjjvusFqtoBvm/OKLL6666qq4uDhjnv/9739A3pVXXilJEubBCT9r1izQFqf9mDFjSH3+zM0338wfwowZbrjhhtdee814JnOvXr0eeeSRhISEl19+eerUqXV1ddjo4cOHL7rook8++eRHP/qR+WHOgCww3b9//+eff/7dd981pmPT2OgDDzwQGxvb0tf87rvvjh49Onr0aEDqwQcfRIPHjRv3i1/8AmRsup7o6OjnnnsuJSXl2muvNR7Pt2/fPpAUi48aNWrevHltHGooLy9vz549TaejqVgPdiyuVQ8//DD26pQpU/D16+vr8TU/++yzmJgY/CKRkZFhYWF4ffrpp//whz+08gUNwYq2ZO4yYygrhlYc0/6cmEGXDaa3t9PW4sA5e0XTj0dRSR39Y6Pf9PQoVmq/oD8V1dHqY5RbThcPotI6+lj/itF2um0c7S9jzXC17XIDgKLidMMISo0koWBQqGMUJyGcXbOP/TLL/KhOnLpwavwE5lP4A2qACfARh9sPVgAAEABJREFUH2GFcJdg369+9Ss+8Dh/bCdgCjABf5jy1ltvgZVgHBzf1q1b4U8xT1pa2g9+8AOYKcwJcmHNeJ0wYcJll1320UcfFRcX33LLLaAkMAHUYnMwsPgTELntttvwKVYLq0vqk0TxjdBCIAyrra6uhncGVqZNm8YbjGb897//bcUkgumA8u9///swVffcc8+rr74KNmGd//rXv3r37g3n27dvX2z0/fffx3qwB3784x8/88wzS5YsAd04MTEdl4ErrrgCqxo/fjy+HbVBK1aswFXqjDPOMD9hrbS0FF/z3//+d4yqn/3sZ//4xz+AyDVr1gCgaBV8N/YGaI69es455+CCNHz4cHwErLfydEzoWDWtymO50WZ15RD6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\" alt=\"实际脚本答题面板：粒子主按钮、错题重答和已答跳过\">","<div><div class=\"step\">03 / 考试</div><h2>开始答题，填入后交卷</h2><ol><li>进入平台考试页面，打开脚本<strong>「考试」</strong>页。</li><li>点击<strong>「开始考试」</strong>，查看抓题和答题进度。</li><li>有未答出的题，点击<strong>「重试未答出题目」</strong>。</li><li>使用手动提交时，点击<strong>「填入答案」</strong>，检查后点击<strong>「提交本次考试」</strong>。</li></ol><div class=\"note\">答题条颜色：<strong>蓝色＝题库，紫色＝AI，红色＝失败。</strong></div></div><img src=\"data:image/png;base64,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\" alt=\"实际脚本考试面板：开始考试、填入答案、提交和重试\">"];
            GM_addStyle("\r\n        #ai-helper-panel, #course-tutorial {\r\n            --panel-transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1), height 0.35s cubic-bezier(0.22, 1, 0.36, 1), padding 0.35s ease, transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, background 0.35s ease, border-color 0.35s ease, border-radius 0.3s ease, box-shadow 0.35s ease, backdrop-filter 0.35s ease, -webkit-backdrop-filter 0.35s ease;\r\n            /* 【2.5.22】面板圆角唯一真源：::before 描边环必须跟随它，否则高级UI(16px)下\r\n               描边环仍用 20px，四角露出双层弧线（双圆角瑕疵）。 */\r\n            --panel-radius: 20px;\r\n        }\n\r\n        /* 整个面板可拖提示：统一抓手（悬停grab，拖动中grabbing），控件区域恢复默认 */\r\n        #ai-helper-panel, #course-tutorial { cursor: grab; }\n\r\n        #ai-helper-panel.dragging, #course-tutorial.dragging { cursor: grabbing !important; }\n\r\n        #ai-helper-panel input, #ai-helper-panel button, #ai-helper-panel textarea, #ai-helper-panel select, #ai-helper-panel label, #ai-helper-panel a,\r\n        #course-tutorial input, #course-tutorial button, #course-tutorial textarea, #course-tutorial select, #course-tutorial label, #course-tutorial a { cursor: default; }\n\r\n        /* iOS 风格开关（复选框 → 开关按钮） */\r\n        #ai-helper-panel .switch-wrap, #course-tutorial .switch-wrap {\r\n            display: inline-flex;\r\n            align-items: center;\r\n            cursor: pointer;\r\n            position: relative;\r\n            width: 42px;\r\n            height: 24px;\r\n        }\n\r\n        #ai-helper-panel .switch-wrap input[type=\"checkbox\"], #course-tutorial .switch-wrap input[type=\"checkbox\"] {\r\n            appearance: none;\r\n            -webkit-appearance: none;\r\n            width: 42px;\r\n            height: 24px;\r\n            border-radius: 999px;\r\n            background: rgba(0,0,0,0.18);\r\n            margin: 0;\r\n            position: absolute;\r\n            z-index: 1;\r\n            opacity: 0;\r\n            outline: none;\r\n            cursor: pointer;\r\n        }\n\r\n        #ai-helper-panel .switch-wrap .switch-track, #course-tutorial .switch-wrap .switch-track {\r\n            width: 42px;\r\n            height: 24px;\r\n            border-radius: 999px;\r\n            background: rgba(0,0,0,0.18);\r\n            position: relative;\r\n            display: inline-block;\r\n            transition: background 0.25s;\r\n            pointer-events: none;\r\n        }\n\r\n        #ai-helper-panel .switch-wrap .switch-track .switch-knob, #course-tutorial .switch-wrap .switch-track .switch-knob {\r\n            position: absolute;\r\n            top: 2px;\r\n            left: 2px;\r\n            width: 20px;\r\n            height: 20px;\r\n            border-radius: 50%;\r\n            background: #fff;\r\n            box-shadow: 0 1px 3px rgba(0,0,0,0.3);\r\n            transition: left 0.25s;\r\n        }\n\r\n        #ai-helper-panel .switch-wrap .switch-track.on, #course-tutorial .switch-wrap .switch-track.on {\r\n            background: #1890ff;\r\n        }\n\r\n        #ai-helper-panel .switch-wrap .switch-track.on .switch-knob, #course-tutorial .switch-wrap .switch-track.on .switch-knob {\r\n            left: 20px;\r\n        }\n\r\n        /* 视频倍速进度条（主面板 + 开发者面板统一样式） */\r\n        #ai-helper-panel input[type=\"range\"],\r\n        #course-tutorial input[type=\"range\"] {\r\n            -webkit-appearance: none;\r\n            appearance: none;\r\n            width: 100%;\r\n            box-sizing: border-box;\r\n            height: 20px;\r\n            background: transparent;\r\n            border: none;\r\n            outline: none;\r\n            margin: 0;\r\n            padding: 0;\r\n        }\n\r\n        #ai-helper-panel input[type=\"range\"]::-webkit-slider-runnable-track,\r\n        #course-tutorial input[type=\"range\"]::-webkit-slider-runnable-track {\r\n            height: 4px;\r\n            border-radius: 999px;\r\n            background: #e5e6eb;\r\n            margin-top: 8px;\r\n        }\n\r\n        #ai-helper-panel input[type=\"range\"]::-webkit-slider-thumb,\r\n        #course-tutorial input[type=\"range\"]::-webkit-slider-thumb {\r\n            -webkit-appearance: none;\r\n            appearance: none;\r\n            width: 18px;\r\n            height: 18px;\r\n            border-radius: 50%;\r\n            background: #fff;\r\n            border: 2px solid #1890ff;\r\n            box-shadow: 0 1px 3px rgba(0,0,0,0.2);\r\n            cursor: pointer;\r\n            margin-top: -7px;\r\n        }\n\r\n        /* 【3.3.0】倍速滑块「推荐区间」染色：轨道在 2x–3x 段填绿。\r\n           区间端点按 min=1 / max=6 线性折算 —— 2x ⇒ 20%，3x ⇒ 40%；\r\n           其余段保持原浅灰，绿色段本身就是推荐标记，不额外加控件。\r\n           （特异性 2 个 id，压过上面 input[type=\"range\"] 那条 #e5e6eb） */\r\n        #ai-helper-panel #video-speed::-webkit-slider-runnable-track,\r\n        #course-tutorial #video-speed::-webkit-slider-runnable-track {\r\n            background: linear-gradient(90deg,\r\n                #e5e6eb 0%, #e5e6eb 20%,\r\n                #52c41a 20%, #52c41a 40%,\r\n                #e5e6eb 40%, #e5e6eb 100%);\r\n        }\n\r\n        #ai-helper-panel .price-note-body, #course-tutorial .price-note-body {\r\n            display: none;\r\n            margin-top: 4px;\r\n            padding: 6px 8px;\r\n            font-size: 10px;\r\n            color: #888;\r\n            line-height: 1.6;\r\n            text-align: left;\r\n            background: rgba(0,0,0,0.03);\r\n            border-radius: 8px;\r\n        }\n\r\n        #ai-helper-panel .price-note-body.open, #course-tutorial .price-note-body.open {\r\n            display: block;\r\n        }\n\r\n        /* 【2.5.11】标题行内的紧凑折叠按钮（参数行「ⓘ 说明」），不占独立一行 */\r\n        #ai-helper-panel .price-note-toggle.inline-note, #course-tutorial .price-note-toggle.inline-note {\r\n            display: inline-block;\r\n            width: auto;\r\n            margin: 0;\r\n            padding: 0;\r\n            font-size: 10px;\r\n            line-height: 1;\r\n            white-space: nowrap;\r\n        }\n\r\n\r\n        /* 开发者独立悬浮窗 —— 与主面板统一风格 */\r\n        #course-tutorial {\r\n            position: fixed;\r\n            top: 120px;\r\n            left: 20px;\r\n            width: 300px;\r\n            min-height: 280px;\r\n            background: #ffffff;\r\n            border-radius: var(--panel-radius, 20px);\r\n            padding: 20px;\r\n            z-index: 10000000;\r\n            font-size: 14px;\r\n            user-select: none;\r\n            display: none;\r\n            flex-direction: column;\r\n            overflow: hidden;\r\n            border: 1px solid rgba(0,0,0,0.08);\r\n            box-shadow: 0 2px 12px rgba(0,0,0,0.12);\r\n            color: #1a1a1a;\r\n            font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", Arial, sans-serif;\r\n            transition: var(--panel-transition);\r\n        }\n\r\n        #course-tutorial.panel-glass {\r\n            background: rgba(255, 255, 255, 0.15);\r\n            backdrop-filter: blur(16px) saturate(200%);\r\n            -webkit-backdrop-filter: blur(16px) saturate(200%);\r\n            border: none;\r\n            box-shadow: 0 0 0 1px rgba(255,255,255,0.2), 0 8px 32px rgba(0,0,0,0.2), inset 0 2px 0 rgba(255,255,255,0.3);\r\n        }\n\r\n        #course-tutorial::before {\r\n            content: '';\r\n            position: absolute; inset: 0;\r\n            border-radius: var(--panel-radius, 20px);   /* 【2.5.22】跟随面板，杜绝双圆角 */\r\n            padding: 1px;\r\n            background: linear-gradient(135deg, rgba(255,255,255,0.8) 0%, rgba(255,255,255,0.2) 50%, rgba(0,0,0,0.1) 100%);\r\n            -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);\r\n            mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);\r\n            -webkit-mask-composite: xor; mask-composite: exclude;\r\n            pointer-events: none; z-index: 10;\r\n            opacity: 0;\r\n            transition: opacity 0.3s ease;\r\n        }\n\r\n        #course-tutorial.panel-glass::before {\r\n            opacity: 1;\r\n        }\n\r\n        #course-tutorial:not(.panel-glass) .dev-highlight {\r\n            display: none;\r\n        }\n\r\n        #course-tutorial.open { display: flex; }\n\r\n        #course-tutorial { transform-origin: top left; }\n\r\n        #course-tutorial.dev-morphing {\r\n            min-height: 0;\r\n            padding: 0 !important;\r\n            transition: none !important;\r\n        }\n\r\n        #course-tutorial.dev-morphing::before { border-radius: inherit; }\n\r\n        #course-tutorial.dev-measuring, #course-tutorial.dev-measuring * {\r\n            transition: none !important;\r\n        }\n\r\n        #course-tutorial .dev-morph-content {\r\n            display: flex;\r\n            flex-direction: column;\r\n            flex-shrink: 0;\r\n            box-sizing: border-box;\r\n        }\n\r\n        #course-tutorial .dev-morph-icon {\r\n            position: absolute;\r\n            inset: 0;\r\n            display: grid;\r\n            place-items: center;\r\n            color: #fff;\r\n            pointer-events: none;\r\n        }\n\r\n        #course-tutorial .dev-highlight {\r\n            position: absolute; width: 180px; height: 180px;\r\n            background: radial-gradient(circle, rgba(255,255,255,0.6) 0%, transparent 70%);\r\n            border-radius: 50%; pointer-events: none; z-index: 5;\r\n            opacity: 0; transition: opacity 0.3s ease; mix-blend-mode: overlay;\r\n        }\n\r\n        #course-tutorial .dev-head {\r\n            display: flex; justify-content: space-between; align-items: center;\r\n            margin-bottom: 12px; padding-bottom: 8px;\r\n            border-bottom: 1px solid rgba(0,0,0,0.1);\r\n            cursor: inherit; font-weight: bold; font-size: 16px; color: #333;\r\n            position: relative; z-index: 11;\r\n        }\n\r\n        #course-tutorial .dev-body {\r\n            position: relative; z-index: 11;\r\n            flex: 1;\r\n            display: flex;\r\n            flex-direction: column;\r\n            overflow: hidden;\r\n        }\n\r\n        #course-tutorial .dev-tabs {\r\n            position: relative;\r\n            display: flex; gap: 4px; margin-bottom: 12px;\r\n            background: rgba(0,0,0,0.05); padding: 3px; border-radius: 999px;\r\n        }\n\r\n        /* dev 面板胶囊滑块（与主面板一致） */\r\n        #course-tutorial .dev-tab-indicator {\r\n            position: absolute;\r\n            top: 3px; bottom: 3px; left: 3px;\r\n            width: 0;\r\n            border-radius: 999px;\r\n            background: #1890ff;\r\n            box-shadow: 0 2px 8px rgba(24,144,255,0.4);\r\n            transition: left 0.7s cubic-bezier(0.22, 1, 0.36, 1), width 0.7s cubic-bezier(0.22, 1, 0.36, 1);\r\n            z-index: 0;\r\n            pointer-events: none;\r\n        }\n\r\n        #course-tutorial .dev-tab-btn {\r\n            position: relative;\r\n            z-index: 1;\r\n            flex: 1; padding: 7px 0; font-size: 12px; font-weight: 600;\r\n            background: transparent; color: #666; border: none; border-radius: 999px;\r\n            cursor: pointer; box-shadow: none; text-align: center;\r\n            transition: background 0.25s, color 0.25s, transform 0.25s;\r\n        }\n\r\n        #course-tutorial .dev-tab-btn.active {\r\n            color: #0b1f3a; font-weight: 600;\r\n            transform: scale(1.12);\r\n        }\n\r\n        /* 覆盖通用 button:hover 蓝色：dev tab 自身 hover 保持透明，仅非激活 tab 显示浅蓝 */\r\n        #course-tutorial .dev-tabs .dev-tab-btn,\r\n        #course-tutorial .dev-tabs .dev-tab-btn:hover {\r\n            background: transparent;\r\n        }\n\r\n        #course-tutorial .dev-tabs .dev-tab-btn:hover:not(.active) {\r\n            background: rgba(24,144,255,0.12);\r\n        }\n\r\n        #course-tutorial .dev-tab-btn:hover:not(.active) {\r\n            background: rgba(24,144,255,0.12); color: #1890ff;\r\n        }\n\r\n        #course-tutorial .dev-tab-view { position: relative; overflow: hidden; }\n\r\n        #course-tutorial .dev-tab-track { display: flex; }\n\r\n        #course-tutorial .dev-tab-view { max-height: calc(100vh - 180px); overflow-y: auto; }\n\r\n        #course-tutorial #exam-advanced-controls .item { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:8px 0; }\n\r\n        #course-tutorial #exam-advanced-controls input[type=\"number\"] { width:64px; box-sizing:border-box; }\n\r\n        #course-tutorial .dev-tab-content { flex: 0 0 100%; min-width: 100%; box-sizing: border-box; display: block; padding: 0 8px; }\n\r\n        /* dev 面板 tab 内容切换动画（与主面板同步，整页平移） */\r\n        #course-tutorial.tab-anim .dev-tab-track {\r\n            transition: transform 0.5s cubic-bezier(0.22,1,0.36,1);\r\n        }\n\r\n        #course-tutorial.tab-anim .dev-tab-view {\r\n            transition: height 0.5s cubic-bezier(0.22,1,0.36,1);\r\n        }\n\r\n        #course-tutorial .dev-ui-sub-tabs {\r\n            position: relative; display: flex; gap: 4px; margin: 2px 0 10px;\r\n            background: rgba(0,0,0,0.05); padding: 3px; border-radius: 999px;\r\n        }\n\r\n        #course-tutorial .dev-ui-sub-indicator {\r\n            position: absolute; top: 3px; bottom: 3px; left: 3px; width: 0;\r\n            border-radius: 999px; background: rgba(24,144,255,0.85);\r\n            transition: left 0.5s cubic-bezier(0.22,1,0.36,1), width 0.5s cubic-bezier(0.22,1,0.36,1);\r\n            pointer-events: none;\r\n        }\n\r\n        #course-tutorial .dev-ui-sub-tab {\r\n            position: relative; z-index: 1; flex: 1; padding: 5px 0; border: 0;\r\n            border-radius: 999px !important; background: transparent; color: #666; font-size: 11px; font-weight: 600;\r\n            box-shadow: none; text-align: center; transition: background 0.25s, color 0.25s;\r\n        }\n\r\n        #course-tutorial .dev-ui-sub-tab.active { color: #fff; }\n\r\n        #course-tutorial .dev-ui-sub-tabs .dev-ui-sub-tab,\r\n        #course-tutorial .dev-ui-sub-tabs .dev-ui-sub-tab:hover {\r\n            border-radius: 999px !important; background: transparent; box-shadow: none; transform: none;\r\n        }\n\r\n        #course-tutorial .dev-ui-sub-tabs .dev-ui-sub-tab:hover:not(.active) {\r\n            background: rgba(24,144,255,0.12); color: #1890ff;\r\n        }\n\r\n        #course-tutorial .dev-ui-sub-view { position: relative; overflow: hidden; }\n\r\n        #course-tutorial .dev-ui-sub-track { display: flex; }\n\r\n        #course-tutorial .dev-ui-sub-content { flex: 0 0 100%; min-width: 100%; box-sizing: border-box; padding: 0 5px; }\n\r\n        #course-tutorial.tab-anim .dev-ui-sub-track { transition: transform 0.5s cubic-bezier(0.22,1,0.36,1); }\n\r\n        #course-tutorial.tab-anim .dev-ui-sub-view { transition: height 0.5s cubic-bezier(0.22,1,0.36,1); }\n\r\n        #course-tutorial #tab-log.dev-tab-content { display: flex; flex-direction: column; overflow: hidden; }\n\r\n        #course-tutorial textarea {\r\n            width: 100%; height: 44px; padding: 4px 6px; border: 1px solid rgba(0,0,0,0.1);\r\n            border-radius: 8px; font-size: 12px; resize: vertical; background: rgba(255,255,255,0.5);\r\n            font-family: inherit; outline: none;\r\n            box-sizing: border-box;   /* 防止 100%+padding 溢出到相邻 tab 页 */\r\n        }\n\r\n        #course-tutorial textarea:focus { border-color: #1890ff; background: rgba(255,255,255,0.8); }\n\r\n        #course-tutorial button {\r\n            background: #1890ff; color: #fff; border: none;\r\n            border-radius: 999px; padding: 6px 14px; cursor: pointer;\r\n            transition: all 0.2s ease; font-weight: 500;\r\n        }\n\r\n        #course-tutorial button:hover {\r\n            background: #40a9ff; transform: translateY(-1px);\r\n        }\n\r\n        #course-tutorial .mini-btn { padding: 2px 8px; font-size: 11px; box-shadow: none; }\n\r\n        #course-tutorial .section-title { font-size: 12px; color: #999; margin: 6px 0 3px; font-weight: bold; }\n\r\n        #course-tutorial .close-btn {\r\n            background: rgba(24,144,255,0.15) !important; color: #1890ff; font-size: 16px;\r\n            cursor: pointer; padding: 2px 8px; box-shadow: none !important; line-height: 1;\r\n        }\n\r\n        #course-tutorial .close-btn:hover { color: #ff4d4f; }\n\r\n        #course-tutorial .item { margin: 8px 0; display: flex; justify-content: space-between; align-items: center; }\n\r\n        #course-tutorial label { font-weight: 500; font-size: 13px; }\n\r\n        #course-tutorial input[type=\"checkbox\"] { accent-color: #1890ff; width: 16px; height: 16px; }\n\r\n\r\n        /* ============ 物理系彩蛋 UI ============ */\r\n        /* 1. 按钮果冻按压（欠阻尼回弹） */\r\n        #ai-helper-panel button, #course-tutorial button { transform-origin: center; will-change: transform; }\n\r\n        #ai-helper-panel button.pressed, #course-tutorial button.pressed {\r\n            transform: scale(0.86) !important;\r\n            transition: transform 0.07s ease !important;\r\n        }\n\r\n        #ai-helper-panel button.jelly-pop, #course-tutorial button.jelly-pop {\r\n            animation: ui-btn-jelly-pop 0.5s cubic-bezier(0.22, 1, 0.36, 1);\r\n        }\n\r\n        /* 2. 开关液态小球（overshoot + 按压拉伸） */\r\n        #ai-helper-panel.fun-jelly-switch .switch-wrap .switch-track .switch-knob,\r\n        #course-tutorial.fun-jelly-switch .switch-wrap .switch-track .switch-knob {\r\n            transition: left 0.28s cubic-bezier(0.34, 1.56, 0.64, 1), transform 0.28s cubic-bezier(0.34, 1.56, 0.64, 1);\r\n        }\n\r\n        #ai-helper-panel.fun-jelly-switch .switch-wrap:active .switch-track .switch-knob,\r\n        #course-tutorial.fun-jelly-switch .switch-wrap:active .switch-track .switch-knob {\r\n            transform: scaleX(1.35) scaleY(0.8);\r\n        }\n\r\n        /* 3. 面板撞墙压缩回弹 */\r\n        #ai-helper-panel.squash, #course-tutorial.squash {\r\n            animation: ui-panel-squash 0.28s cubic-bezier(0.22, 1, 0.36, 1);\r\n        }\n\r\n        /* 乳白磨砂：保留鼠标倾斜与 Tab 滑块，压低其他视觉噪声。 */\r\n        #ai-helper-panel.panel-glass, #course-tutorial.panel-glass {\r\n            background: rgba(248, 250, 253, calc(0.72 * var(--panel-opacity, 1)));\r\n            backdrop-filter: blur(var(--glass-blur, 28px)) saturate(125%);\r\n            -webkit-backdrop-filter: blur(var(--glass-blur, 28px)) saturate(125%);\r\n            border: 1px solid rgba(255,255,255,0.92);\r\n            box-shadow: 0 12px 36px rgba(28,42,66,0.12), 0 0 0 1px rgba(28,42,66,0.06);\r\n            color: #273244;\r\n        }\n\r\n        /* 拖动浮层时暂停背景采样，避免文字底图在合成层重绘中闪烁。 */\r\n        #ai-helper-panel.panel-glass:not(.mini):not(.water-ball), #course-tutorial.panel-glass {\r\n            padding: 16px;\r\n            border-radius: 16px;\r\n            --panel-radius: 16px;   /* 【2.5.22】同步描述边环，与面板圆角保持一致 */\r\n        }\n\r\n        /* 与主面板共用外观过渡；文字布局属性也必须有可插值的起止值。 */\r\n        #course-tutorial { box-sizing: border-box; }\n\r\n        #course-tutorial .dev-head {\r\n            line-height: 1.4; letter-spacing: 0; font-weight: 600;\r\n            transition: padding 0.35s ease, font-size 0.35s ease, letter-spacing 0.35s ease, color 0.35s ease;\r\n        }\n\r\n        #course-tutorial .item {\r\n            line-height: 1.4; gap: 0;\r\n            transition: padding 0.35s ease, font-size 0.35s ease, line-height 0.35s ease, gap 0.35s ease;\r\n        }\n\r\n        #ai-helper-panel.panel-glass .head, #course-tutorial.panel-glass .dev-head {\r\n            margin-bottom: 12px;\r\n            padding-bottom: 12px;\r\n            border-bottom-color: rgba(28,42,66,0.07);\r\n        }\n\r\n        #ai-helper-panel.panel-glass .head span, #course-tutorial.panel-glass .dev-head {\r\n            font-size: 14px;\r\n            font-weight: 600;\r\n            letter-spacing: 0.2px;\r\n            color: #273244;\r\n        }\n\r\n        #ai-helper-panel.panel-glass .item, #course-tutorial.panel-glass .item {\r\n            margin: 8px 0;\r\n            gap: 10px;\r\n            font-size: 12px;\r\n            line-height: 1.6;\r\n        }\n\r\n        #course-tutorial.panel-glass #tab-ui .item .item { padding: 4px 0; }\n\r\n        #ai-helper-panel.panel-glass button:not(.panel-tab):not(.intro-sub-tab),\r\n        #course-tutorial.panel-glass button:not(.dev-tab-btn) {\r\n            border-radius: 8px;\r\n            box-shadow: none;\r\n            transition: background 150ms ease, transform 120ms ease;\r\n        }\n\r\n        #ai-helper-panel.panel-glass button:hover, #course-tutorial.panel-glass button:hover {\r\n            transform: none;\r\n        }\n\r\n        #ai-helper-panel.panel-glass button:active, #course-tutorial.panel-glass button:active {\r\n            transform: scale(0.97);\r\n        }\n\r\n        #ai-helper-panel.panel-glass .panel-tabs, #ai-helper-panel.panel-glass .intro-sub-tabs,\r\n        #course-tutorial.panel-glass .dev-tabs { background: rgba(28,42,66,0.045); }\n\r\n        #ai-helper-panel.panel-glass .panel-tab.active, #course-tutorial.panel-glass .dev-tab-btn.active {\r\n            color: #fff;\r\n            transform: none;\r\n        }\n\r\n        #ai-helper-panel.panel-glass .panel-tab-indicator, #course-tutorial.panel-glass .dev-tab-indicator {\r\n            box-shadow: 0 2px 5px rgba(24,144,255,0.18);\r\n        }\n\r\n        #ai-helper-panel.panel-glass input[type=\"text\"], #course-tutorial.panel-glass textarea {\r\n            background: rgba(255,255,255,0.8);\r\n            border-color: rgba(28,42,66,0.1);\r\n        }\n\r\n        #ai-helper-panel .panel-tab-track, #course-tutorial .dev-tab-track,\r\n        #course-tutorial .dev-ui-sub-track { align-items: flex-start; }\n\r\n        /* 导航和内容共用一个透视平面，内部 carousel 继续各自裁切。 */\r\n        #ai-helper-panel .panel-depth-layer, #course-tutorial .panel-depth-layer {\r\n            display: flex;\r\n            flex-direction: column;\r\n            min-width: 0;\r\n            transition: transform 0.18s ease-out;\r\n        }\n\r\n        #ai-helper-panel .head > span, #course-tutorial .dev-head > span {\r\n            transition: translate 0.18s ease-out, transform 0.18s ease-out;\r\n        }\n\r\n            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging),\r\n            #course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) {\r\n                box-shadow: calc(var(--depth-x, 0) * -5px) calc(12px - var(--depth-y, 0) * 4px) 36px rgba(28,42,66,0.12),\r\n                    0 0 0 1px rgba(28,42,66,0.06);\r\n            }\n\r\n            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging) .head > span,\r\n            #course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) .dev-head > span {\r\n                translate: calc(var(--depth-x, 0) * 2.5px) calc(var(--depth-y, 0) * 2.5px);\r\n            }\n\r\n            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging) .head > span,\r\n            #course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) .dev-head > span,\r\n            #ai-helper-panel.panel-glass:not(.mini):not(.water-ball):not(.dragging) .panel-depth-layer,\r\n            #course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) .panel-depth-layer {\r\n                transform: perspective(1000px) rotateX(calc(var(--depth-y, 0) * -2.6deg)) rotateY(calc(var(--depth-x, 0) * 3.2deg));\r\n            }\n\r\n        #ai-helper-panel button:focus-visible, #course-tutorial button:focus-visible,\r\n        #ai-helper-panel .switch-wrap:has(input:focus-visible), #course-tutorial .switch-wrap:has(input:focus-visible) {\r\n            outline: 2px solid #1890ff;\r\n            outline-offset: 3px;\r\n        }");
            GM_addStyle(`#course-tutorial.panel-glass{transform:none}#course-tutorial{left:max(12px,calc(50vw - 320px));top:60px;right:auto;width:min(640px,calc(100vw - 24px));max-height:calc(100vh - 84px);padding:0}#course-tutorial header{flex-shrink:0}#course-tutorial .panel-depth-layer{display:flex;flex-direction:column;min-height:0;overflow:hidden}#course-tutorial nav.dev-tabs{margin:14px 20px;padding:5px;flex-shrink:0;position:relative}#course-tutorial nav.dev-tabs button.dev-tab-btn{border-radius:24px;background:transparent;padding:9px 14px}#course-tutorial nav.dev-tabs button.dev-tab-btn.active{background:transparent;color:white}#course-tutorial .dev-tab-indicator{pointer-events:none;background:#1890ff;position:absolute;top:5px;bottom:5px;border-radius:999px;z-index:0}#course-tutorial nav.dev-tabs button{position:relative;z-index:1;flex:1}#course-tutorial nav.dev-tabs{display:flex;gap:4px;background:rgba(28,42,66,.045);border-radius:999px}#course-tutorial article{flex:1;overflow:auto}#course-tutorial .dev-highlight{width:260px;height:260px;inset:auto;z-index:0}#course-tutorial header,#course-tutorial .panel-depth-layer{position:relative;z-index:1}`);
            panel.querySelector('header').classList.add('dev-head');
            const title=panel.querySelector('header strong'),span=document.createElement('span');span.textContent=title.textContent;title.replaceWith(span);
            const layer=document.createElement('div');layer.className='panel-depth-layer';
            pages.splice(2,0,'<div><div class="step">03 / 视频学习</div><h2>第一次手动播放，后续自动续学</h2><p>保持当前设置，第一次手动播放视频，即可自动完成没看完的课程。</p></div>');
            pages[3]=pages[3].replace('03 / 考试','04 / 考试');
            const nav=panel.querySelector('nav'),content=panel.querySelector('article');
            nav.classList.add('dev-tabs');
            const indicator=document.createElement('span');indicator.className='dev-tab-indicator';nav.prepend(indicator);
            panel.appendChild(layer);layer.append(nav,content);
            GM_addStyle(`@media (hover:hover) and (prefers-reduced-motion:no-preference){#course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) .panel-depth-layer,#course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) .dev-head>span{transform:perspective(1000px) rotateX(calc(var(--depth-y,0)*-2.6deg)) rotateY(calc(var(--depth-x,0)*3.2deg))}#course-tutorial.panel-glass:not(.dragging):not(.dev-morphing) .dev-head>span{translate:calc(var(--depth-x,0)*2.5px) calc(var(--depth-y,0)*2.5px)}}#course-tutorial:not(.tab-anim) .dev-tab-indicator{transition:none}`);
            GM_addStyle("#course-tutorial{width:min(800px,calc(100vw - 32px));left:max(16px,calc(50vw - 400px));top:40px;max-height:calc(100vh - 80px)}#course-tutorial header{padding:12px 20px}#course-tutorial nav.dev-tabs{margin:10px 18px 12px;padding:4px}#course-tutorial nav.dev-tabs button.dev-tab-btn{padding:7px 12px}#course-tutorial #tutorial-content{display:grid;grid-template-columns:minmax(0,1fr) 235px;gap:22px;align-items:start;padding:0 20px 20px;line-height:1.75}#course-tutorial #tutorial-content>div{min-width:0}#course-tutorial #tutorial-content>img{width:100%;margin:0;position:sticky;top:0;border-radius:12px}#course-tutorial h2{font-size:20px;line-height:1.45;margin:7px 0 12px}#course-tutorial h2:nth-of-type(2){font-size:17px!important;margin:16px 0 8px!important}#course-tutorial p{margin:8px 0}#course-tutorial li{margin:7px 0}#course-tutorial ol{margin:8px 0 12px;padding-left:21px}#course-tutorial .step{font-size:12px;letter-spacing:.6px;margin:2px 0 5px}#course-tutorial .note{padding:9px 12px;border-radius:0 8px 8px 0;font-size:13px}@media(max-width:650px){#course-tutorial{width:calc(100vw - 24px);left:12px;top:24px;max-height:calc(100vh - 48px)}#course-tutorial #tutorial-content{grid-template-columns:1fr;gap:16px;padding:0 16px 18px}#course-tutorial #tutorial-content>img{position:static;width:min(100%,300px);justify-self:center}#course-tutorial nav.dev-tabs{margin:8px 14px 12px}#course-tutorial nav.dev-tabs button.dev-tab-btn{padding:8px 4px}}");
            this.render=()=>DevPanel.updateTabIndicator(panel);
            const select=index=>{const oldHeight=panel.getBoundingClientRect().height;this.heightAnimation?.cancel();this.tab=index;content.getAnimations().forEach(a=>a.cancel());content.innerHTML=pages[index];content.scrollTop=0;if(currentConfig.tabAnimEnabled&&!matchMedia('(prefers-reduced-motion: reduce)').matches)content.animate([{opacity:.3,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:220,easing:'ease-out'});nav.querySelectorAll('button').forEach((b,i)=>{b.setAttribute('aria-selected',String(i===index));b.classList.toggle('active',i===index);b.tabIndex=i===index?0:-1;});content.setAttribute('aria-labelledby','tutorial-tab-'+index);DevPanel.updateTabIndicator(panel);if(this.isOpen&&!this.animation&&currentConfig.tabAnimEnabled&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const nextHeight=panel.getBoundingClientRect().height;this.heightAnimation=panel.animate([{height:oldHeight+'px'},{height:nextHeight+'px'}],{duration:350,easing:'cubic-bezier(.22,1,.36,1)'});}};
            ['1 · 激活','2 · 课程答题','3 · 视频','4 · 考试'].forEach((label,index)=>{const b=document.createElement('button');b.className='dev-tab-btn';b.id='tutorial-tab-'+index;b.textContent=label;b.setAttribute('role','tab');b.setAttribute('aria-controls','tutorial-content');b.onclick=()=>select(index);b.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();const next=(index+(e.key==='ArrowRight'?1:pages.length-1))%pages.length;select(next);nav.querySelectorAll('button')[next].focus();}};nav.appendChild(b);});
            panel.querySelector('.tutorial-close').onclick=()=>DevPanel.setOpen.call(this,false);
            panel.onkeydown=e=>{if(e.key==='Escape'&&this.isOpen)DevPanel.setOpen.call(this,false);};
            new ResizeObserver(()=>DevPanel.updateTabIndicator(panel)).observe(nav);
            DevPanel.bindDrag.call(this,panel);panel.querySelectorAll('button').forEach(b=>utils.jellyPress(b));select(this.tab);
        }
    };

    function confirmCourseAction(title,description,cancelLabel,confirmLabel){return new Promise(resolve => {
                            const overlay = utils.showBigNotice(title, description, 'warning', false);
                            overlay.setAttribute('role', 'dialog');
                            overlay.setAttribute('aria-modal', 'true');
                            overlay.setAttribute('aria-label', title);
                            const box = overlay.firstElementChild;
                            box.style.cssText = 'background:#f8fafc;color:#172b4d;padding:32px;border-radius:18px;box-shadow:0 20px 70px #0004;text-align:left;width:560px;max-width:calc(100vw - 48px);box-sizing:border-box';
                            box.firstElementChild.style.cssText = 'font-size:24px;font-weight:700;line-height:1.4;color:#173f82';
                            box.children[1].style.cssText = 'margin-top:18px;font-size:15px;line-height:1.8;color:#42526b';
                            const finish = value => { overlay.remove(); resolve(value); };
                            for (const [label, value] of [[cancelLabel, false], [confirmLabel, true]]) {
                                const button = document.createElement('button');
                                button.textContent = label;
                                button.style.cssText = 'margin:24px 8px 0;padding:12px 22px;border:0;border-radius:8px;font-size:16px;cursor:pointer';
                                button.style.background = value ? '#e7edf5' : '#173f82';
                                button.style.color = value ? '#173f82' : '#ffffff';
                                button.onclick = () => finish(value);
                                box.appendChild(button);
                                if (!value) button.focus();
                            }
                            overlay.onkeydown = event => {
                                if (event.key === 'Escape') { event.preventDefault(); finish(false); }
                                if (event.key === 'Tab') {
                                    event.preventDefault();
                                    const buttons = [...box.querySelectorAll('button')];
                                    buttons.find(button => button !== document.activeElement).focus();
                                }
                            };
                        });}
    if (document.readyState === 'complete') init();
    else window.addEventListener('load', init);

})();