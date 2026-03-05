/* ============================================================
   宅建 一問一答 — app.js
   Vanilla JS SPA (No build, no framework)
   ============================================================ */
(() => {
    'use strict';

    // ── Config ─────────────────────────────────────────────
    const API_BASE = 'https://takken-api.tmiz-co-jp.workers.dev/api';   // Same origin when served from Pages + Workers

    const TOPICS = {
        gyouhou: { label: '宅建業法', icon: '📘' },
        minpou: { label: '民法', icon: '⚖️' },
        touki: { label: '登記', icon: '📄' },
        hourei: { label: '法令', icon: '🏙️' },
        tax: { label: '税', icon: '💰' },
    };

    // ── State ──────────────────────────────────────────────
    let currentTopic = null;
    let currentQuestion = null;
    let answered = false;

    // ── DOM Refs ───────────────────────────────────────────
    const $ = id => document.getElementById(id);
    const pages = {
        home: $('page-home'),
        quiz: $('page-quiz'),
        stats: $('page-stats'),
    };

    const dom = {
        topicGrid: $('topic-grid'),
        btnStats: $('btn-stats'),
        quizTopicLabel: $('quiz-topic-label'),
        questionText: $('question-text'),
        answerButtons: $('answer-buttons'),
        btnMaru: $('btn-maru'),
        btnBatsu: $('btn-batsu'),
        resultArea: $('result-area'),
        resultBadge: $('result-badge'),
        explanationBox: $('explanation-box'),
        btnNext: $('btn-next'),
        btnQuizBack: $('btn-quiz-back'),
        btnStatsBack: $('btn-stats-back'),
        heatmapGrid: $('heatmap-grid'),
        statsDetail: $('stats-detail'),
    };

    // ── Auth ───────────────────────────────────────────────
    async function ensureUser() {
        let token = localStorage.getItem('takken_token');
        if (token) return token;

        const res = await fetch(`${API_BASE}/auth/anonymous`, { method: 'POST' });
        if (!res.ok) throw new Error('Auth failed');
        const data = await res.json();
        localStorage.setItem('takken_token', data.user_token);
        return data.user_token;
    }

    async function authFetch(path, opts = {}) {
        const token = await ensureUser();
        opts.headers = { ...opts.headers, 'Authorization': `Bearer ${token}` };
        if (opts.body && typeof opts.body === 'object') {
            opts.headers['Content-Type'] = 'application/json';
            opts.body = JSON.stringify(opts.body);
        }
        return fetch(`${API_BASE}${path}`, opts);
    }

    // ── Navigation ─────────────────────────────────────────
    function showPage(name) {
        Object.values(pages).forEach(p => p.classList.remove('active'));
        pages[name].classList.add('active');
    }

    // ── Home ───────────────────────────────────────────────
    async function loadHomeStats() {
        try {
            const res = await authFetch('/stats/summary');
            if (!res.ok) return;
            const data = await res.json();
            data.forEach(s => {
                const el = $(`acc-${s.topic}`);
                if (el) el.textContent = s.attempts > 0 ? `${s.accuracy}%` : '—';
            });
        } catch { /* silent on home load */ }
    }

    // ── Quiz ───────────────────────────────────────────────
    async function startQuiz(topic) {
        currentTopic = topic;
        dom.quizTopicLabel.textContent = TOPICS[topic].icon + ' ' + TOPICS[topic].label;
        showPage('quiz');
        await loadQuestion();
    }

    async function loadQuestion() {
        answered = false;
        dom.answerButtons.classList.remove('hidden');
        dom.resultArea.classList.add('hidden');
        dom.btnMaru.disabled = false;
        dom.btnBatsu.disabled = false;
        dom.questionText.textContent = '';

        // Show spinner
        dom.questionText.innerHTML = '<div class="loading-spinner"></div>';

        try {
            const res = await authFetch(`/question/next?topic=${currentTopic}`);
            if (!res.ok) {
                dom.questionText.textContent = '問題の取得に失敗しました';
                return;
            }
            currentQuestion = await res.json();
            dom.questionText.textContent = currentQuestion.question;
        } catch {
            dom.questionText.textContent = '通信エラーが発生しました';
        }
    }

    async function submitAnswer(given) {
        if (answered || !currentQuestion) return;
        answered = true;
        dom.btnMaru.disabled = true;
        dom.btnBatsu.disabled = true;

        try {
            const res = await authFetch('/answer', {
                method: 'POST',
                body: {
                    session_id: currentQuestion.session_id,
                    question_id: currentQuestion.question_id,
                    given_answer: given,
                },
            });

            if (!res.ok) throw new Error('submit failed');

            const result = await res.json();

            dom.resultBadge.className = 'result-badge ' + (result.is_correct ? 'correct' : 'incorrect');
            dom.resultBadge.textContent = result.is_correct ? '🎉 正解！' : '😣 不正解';
            dom.explanationBox.textContent = result.explanation;
            dom.resultArea.classList.remove('hidden');
            dom.answerButtons.classList.add('hidden');
        } catch {
            dom.questionText.textContent = '回答送信に失敗しました';
        }
    }

    // ── Stats ──────────────────────────────────────────────
    function heatClass(accuracy, hasData) {
        if (!hasData) return 'level-none';
        if (accuracy >= 85) return 'level-dgreen';
        if (accuracy >= 70) return 'level-lgreen';
        if (accuracy >= 50) return 'level-yellow';
        return 'level-red';
    }

    function barColor(accuracy) {
        if (accuracy >= 85) return 'var(--green)';
        if (accuracy >= 70) return 'var(--green-light)';
        if (accuracy >= 50) return 'var(--yellow)';
        return 'var(--red)';
    }

    async function loadStats() {
        showPage('stats');
        dom.heatmapGrid.innerHTML = '<div class="loading-spinner" style="grid-column:1/-1"></div>';
        dom.statsDetail.innerHTML = '';

        try {
            const res = await authFetch('/stats/summary');
            if (!res.ok) throw new Error();
            const data = await res.json();

            // Heatmap
            dom.heatmapGrid.innerHTML = Object.keys(TOPICS).map(t => {
                const s = data.find(d => d.topic === t) || { attempts: 0, correct: 0, accuracy: 0 };
                const hasData = s.attempts > 0;
                const lvl = heatClass(s.accuracy, hasData);
                return `
          <div class="heatmap-cell ${lvl}">
            <span class="hm-icon">${TOPICS[t].icon}</span>
            <span class="hm-pct">${hasData ? s.accuracy + '%' : '—'}</span>
            <span class="hm-lbl">${TOPICS[t].label}</span>
          </div>
        `;
            }).join('');

            // Detail rows
            dom.statsDetail.innerHTML = Object.keys(TOPICS).map(t => {
                const s = data.find(d => d.topic === t) || { attempts: 0, correct: 0, accuracy: 0 };
                const hasData = s.attempts > 0;
                return `
          <div class="stat-row">
            <span class="stat-icon">${TOPICS[t].icon}</span>
            <div class="stat-info">
              <div class="stat-name">${TOPICS[t].label}</div>
              <div class="stat-sub">${s.correct}/${s.attempts} 問正解</div>
              <div class="stat-bar-wrapper">
                <div class="stat-bar" style="width:${hasData ? s.accuracy : 0}%;background:${barColor(s.accuracy)}"></div>
              </div>
            </div>
            <span class="stat-pct" style="color:${barColor(s.accuracy)}">${hasData ? s.accuracy + '%' : '—'}</span>
          </div>
        `;
            }).join('');
        } catch {
            dom.heatmapGrid.innerHTML = '<p style="text-align:center;color:var(--text-secondary);grid-column:1/-1">データ取得に失敗しました</p>';
        }
    }

    // ── Event Binding ──────────────────────────────────────
    dom.topicGrid.addEventListener('click', e => {
        const card = e.target.closest('.topic-card');
        if (!card) return;
        startQuiz(card.dataset.topic);
    });

    dom.btnMaru.addEventListener('click', () => submitAnswer('O'));
    dom.btnBatsu.addEventListener('click', () => submitAnswer('X'));
    dom.btnNext.addEventListener('click', () => loadQuestion());
    dom.btnStats.addEventListener('click', () => loadStats());

    dom.btnQuizBack.addEventListener('click', () => {
        showPage('home');
        loadHomeStats();
    });

    dom.btnStatsBack.addEventListener('click', () => {
        showPage('home');
        loadHomeStats();
    });

    // ── Init ───────────────────────────────────────────────
    (async () => {
        await ensureUser();
        loadHomeStats();
    })();

})();
