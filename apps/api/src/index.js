// Simple Rate Limiting Map (in-memory, per isolate)
const rateLimitMap = new Map();

function handleCors(request, env) {
  const origin = request.headers.get("Origin") || "*";
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
    },
  });
}

function jsonResponse(data, status = 200, origin = "*") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": origin,
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return handleCors(request, env);
    }

    const url = new URL(request.url);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const origin = request.headers.get("Origin") || "*";

    // Rate Limiting (100 req per minute per IP)
    const now = Date.now();
    const rateLimit = rateLimitMap.get(ip) || { count: 0, resetAt: now + 60000 };
    if (now > rateLimit.resetAt) {
      rateLimit.count = 1;
      rateLimit.resetAt = now + 60000;
    } else {
      rateLimit.count++;
      if (rateLimit.count > 300) { // generous for MVP
        return jsonResponse({ error: "Too Many Requests" }, 429, origin);
      }
    }
    rateLimitMap.set(ip, rateLimit);

    try {
      // Auth POST
      if (request.method === "POST" && url.pathname === "/api/auth/anonymous") {
        const userId = crypto.randomUUID();
        // token = userId for MVP
        await env.DB.prepare('INSERT INTO users (id) VALUES (?)').bind(userId).run();
        return jsonResponse({ user_token: userId, user_id: userId }, 200, origin);
      }

      // Check Authorization
      const authHeader = request.headers.get("Authorization");
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return jsonResponse({ error: "Unauthorized" }, 401, origin);
      }
      const userId = authHeader.split(" ")[1];

      // GET /api/question/next
      if (request.method === "GET" && url.pathname === "/api/question/next") {
        const topic = url.searchParams.get("topic");
        if (!topic) return jsonResponse({ error: "missing topic" }, 400, origin);

        // 1. Review (due schedules)
        let q = await env.DB.prepare(`
          SELECT q.* FROM questions q
          JOIN schedules s ON q.id = s.question_id
          WHERE q.topic = ? AND s.user_id = ? AND s.due_at <= CURRENT_TIMESTAMP
          ORDER BY s.due_at ASC LIMIT 1
        `).bind(topic, userId).first();

        // 2. Mistakes
        if (!q) {
          q = await env.DB.prepare(`
            SELECT q.* FROM questions q
            JOIN attempts a ON q.id = a.question_id
            LEFT JOIN schedules s ON q.id = s.question_id AND s.user_id = a.user_id
            WHERE q.topic = ? AND a.user_id = ? AND a.is_correct = 0 AND s.question_id IS NULL
            ORDER BY a.answered_at DESC LIMIT 1
          `).bind(topic, userId).first();
        }

        // 3. Unseen
        if (!q) {
          q = await env.DB.prepare(`
            SELECT q.* FROM questions q
            LEFT JOIN attempts a ON q.id = a.question_id AND a.user_id = ?
            WHERE q.topic = ? AND a.question_id IS NULL
            ORDER BY RANDOM() LIMIT 1
          `).bind(userId, topic).first();
        }

        // 4. Random from all
        if (!q) {
          q = await env.DB.prepare(`
            SELECT * FROM questions WHERE topic = ? ORDER BY RANDOM() LIMIT 1
          `).bind(topic).first();
        }

        if (!q) return jsonResponse({ error: "No questions found" }, 404, origin);

        return jsonResponse({
          question_id: q.id,
          topic: q.topic,
          question: q.question,
          format: q.format,
          session_id: crypto.randomUUID()
        }, 200, origin);
      }

      // POST /api/answer
      if (request.method === "POST" && url.pathname === "/api/answer") {
        const body = await request.json();
        const { question_id, given_answer } = body;
        if (!question_id || !given_answer) return jsonResponse({ error: "missing fields" }, 400, origin);

        const q = await env.DB.prepare(`SELECT answer, explanation FROM questions WHERE id = ?`).bind(question_id).first();
        if (!q) return jsonResponse({ error: "Question not found" }, 404, origin);

        const is_correct = (q.answer === given_answer) ? 1 : 0;

        await env.DB.prepare(`
          INSERT INTO attempts (user_id, question_id, given_answer, is_correct)
          VALUES (?, ?, ?, ?)
        `).bind(userId, question_id, given_answer, is_correct).run();

        let schedule = await env.DB.prepare(`SELECT * FROM schedules WHERE user_id = ? AND question_id = ?`).bind(userId, question_id).first();
        
        let targetDate = new Date();
        let nextDueAt;
        if (is_correct) {
          let newStreak = (schedule ? schedule.streak : 0) + 1;
          let newInterval = newStreak === 1 ? 1 : newStreak === 2 ? 3 : newStreak === 3 ? 7 : 14;
          targetDate.setDate(targetDate.getDate() + newInterval);
          nextDueAt = targetDate.toISOString().replace('T', ' ').substring(0, 19);

          if (schedule) {
            await env.DB.prepare(`UPDATE schedules SET streak = ?, interval_days = ?, due_at = ? WHERE user_id = ? AND question_id = ?`)
              .bind(newStreak, newInterval, nextDueAt, userId, question_id).run();
          } else {
            await env.DB.prepare(`INSERT INTO schedules (user_id, question_id, due_at, streak, interval_days, lapses) VALUES (?, ?, ?, ?, ?, ?)`)
              .bind(userId, question_id, nextDueAt, newStreak, newInterval, 0).run();
          }
        } else {
          targetDate.setMinutes(targetDate.getMinutes() + 10);
          nextDueAt = targetDate.toISOString().replace('T', ' ').substring(0, 19);
          
          if (schedule) {
            await env.DB.prepare(`UPDATE schedules SET streak = 0, interval_days = 0, lapses = lapses + 1, due_at = ? WHERE user_id = ? AND question_id = ?`)
              .bind(nextDueAt, userId, question_id).run();
          } else {
            await env.DB.prepare(`INSERT INTO schedules (user_id, question_id, due_at, streak, interval_days, lapses) VALUES (?, ?, ?, ?, ?, ?)`)
              .bind(userId, question_id, nextDueAt, 0, 0, 1).run();
          }
        }

        return jsonResponse({
          is_correct,
          correct_answer: q.answer,
          explanation: q.explanation,
          next_due_at: nextDueAt
        }, 200, origin);
      }

      // GET /api/stats/summary
      if (request.method === "GET" && url.pathname === "/api/stats/summary") {
        const stats = await env.DB.prepare(`
          SELECT 
            q.topic, 
            COUNT(a.id) as attempts, 
            SUM(a.is_correct) as correct
          FROM questions q
          LEFT JOIN attempts a ON q.id = a.question_id AND a.user_id = ?
          GROUP BY q.topic
        `).bind(userId).all();

        const summary = stats.results.map(row => {
          const attempts = row.attempts || 0;
          const correct = row.correct || 0;
          const accuracy = attempts > 0 ? Math.round((correct / attempts) * 100) : 0;
          return { topic: row.topic, attempts, correct, accuracy };
        });

        const topics = ['gyouhou', 'minpou', 'touki', 'hourei', 'tax'];
        const result = topics.map(t => summary.find(s => s.topic === t) || { topic: t, attempts: 0, correct: 0, accuracy: 0 });

        return jsonResponse(result, 200, origin);
      }

      return jsonResponse({ error: "Not Found" }, 404, origin);
    } catch (error) {
      console.error(error);
      return jsonResponse({ error: String(error) }, 500, origin);
    }
  }
};
