/* =====================================================================
 * Vercel Serverless Function: GET /api/live-queue
 * - Returns only the 3 tiny queue fields (id, current_serial, queue_updated_date)
 * - Cached at Vercel Edge CDN for 10s (stale-while-revalidate 20s)
 * - Allows 2,000+ simultaneous visitors while hitting Supabase <= 1x per 10s
 * ===================================================================== */
const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://zslaypyrgstkfljplcsp.supabase.co";
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  "sb_publishable_hg0RWNXQE5yIp-GPuDV6kw_zsY6OWoH";

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.setHeader("Cache-Control", "no-store");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const endpoint =
    SUPABASE_URL.replace(/\/+$/, "") +
    "/rest/v1/doctors?select=id,current_serial,queue_updated_date&is_active=eq.true&order=display_order.asc,id.asc";

  try {
    const upstream = await fetch(endpoint, {
      method: "GET",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + SUPABASE_ANON_KEY,
        Accept: "application/json"
      }
    });

    if (!upstream.ok) {
      res.setHeader("Cache-Control", "no-store");
      return res.status(502).json({
        error: "Upstream error",
        status: upstream.status
      });
    }

    const rows = await upstream.json();
    const doctors = Array.isArray(rows) ? rows : [];

    res.setHeader(
      "Cache-Control",
      "public, s-maxage=10, stale-while-revalidate=20"
    );
    res.setHeader(
      "CDN-Cache-Control",
      "public, s-maxage=10, stale-while-revalidate=20"
    );
    res.setHeader(
      "Vercel-CDN-Cache-Control",
      "public, s-maxage=10, stale-while-revalidate=20"
    );
    res.setHeader("Content-Type", "application/json; charset=utf-8");

    if (req.method === "HEAD") {
      return res.status(200).end();
    }

    return res.status(200).json({
      doctors: doctors,
      updated_at: new Date().toISOString()
    });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(502).json({
      error: "Failed to fetch live queue"
    });
  }
};
