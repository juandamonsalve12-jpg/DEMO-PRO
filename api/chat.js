export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const {
    message,
    channel = {},
    preferredName = '',
    empresaId = 'global_assist',
    history = []
  } = req.body || {};

  if (!message) {
    return res.status(400).json({ error: 'Mensaje vacío' });
  }

  const SUPABASE_URL = 'https://lbkzggukbsihavqvhqwo.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_rfiTFWEdhESK0Ut-6RbFNA_dBNmVSsF';

  // 1. Leer conocimiento dinámico en tiempo real desde Supabase
  let reglasNube = '';
  try {
    const kbRes = await fetch(
      `${SUPABASE_URL}/rest/v1/conocimiento_equipo?empresa_id=eq.${encodeURIComponent(empresaId)}&select=titulo,respuesta&order=id.desc&limit=50`,
      {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`
        }
      }
    );
    if (kbRes.ok) {
      const kbData = await kbRes.json();
      if (Array.isArray(kbData) && kbData.length > 0) {
        reglasNube = kbData
          .map((item) => `- ${item.titulo}: ${item.respuesta}`)
          .join('\n');
      }
    }
  } catch (err) {
    console.error('Error leyendo conocimiento de Supabase:', err);
  }

  const nombreTrato = preferredName || channel.name || 'Asesor';
  const esBoss = channel.role === 'boss';

  const systemPrompt = `
Eres "Juanda Responde" (powered by JM Growth & Sale), copiloto comercial en tiempo real para equipos de ventas.
Usuario activo: ${nombreTrato} (Rol: ${esBoss ? 'Líder / Administrador' : 'Asesor comercial'}).
Empresa activa: ${empresaId}.

REGLAS DE RESPUESTA:
- Responde corto, directo al grano y natural, listo para leer en plena llamada.
- Sin rodeos teóricos ni fórmulas matemáticas raras.
- Si el usuario reporta una venta (ej: "hoy vendí 1 de asistencia cc 1037..."), felicítalo breve y confirma que quedó sincronizada en el tablero del equipo.

CONOCIMIENTO Y REGLAS VIGENTES ACTUALIZADAS EN TIEMPO REAL POR EL LÍDER:
${reglasNube || 'Usa tu conocimiento comercial estándar sobre manejo de objeciones, cierres de doble alternativa y estructura de llamada.'}
`.trim();

  try {
    const geminiKey = process.env.GEMINI_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;

    if (!geminiKey && !openaiKey) {
      return res.status(500).json({
        error: 'Falta configurar GEMINI_API_KEY o OPENAI_API_KEY en las variables de entorno de Vercel.'
      });
    }

    if (geminiKey) {
      const contents = [
        ...history.slice(-8).map((h) => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.content }]
        })),
        { role: 'user', parts: [{ text: message }] }
      ];

      const aiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents
          })
        }
      );

      const aiData = await aiRes.json();

      if (!aiRes.ok) {
        const apiMsg = aiData?.error?.message || 'Error al consultar la API de Gemini.';
        return res.status(aiRes.status).json({ error: apiMsg });
      }

      const reply =
        aiData?.candidates?.[0]?.content?.parts?.[0]?.text ||
        'No se pudo generar respuesta en este momento.';

      return res.status(200).json({ reply });
    }

    const oaRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          ...history.slice(-8),
          { role: 'user', content: message }
        ]
      })
    });

    const oaData = await oaRes.json();

    if (!oaRes.ok) {
      const oaMsg = oaData?.error?.message || 'Error al consultar la API de OpenAI.';
      return res.status(oaRes.status).json({ error: oaMsg });
    }

    const reply =
      oaData?.choices?.[0]?.message?.content ||
      'No se pudo generar respuesta en este momento.';

    return res.status(200).json({ reply });
  } catch (error) {
    console.error('Error en /api/chat:', error);
    return res.status(500).json({ error: 'Error interno conectando con el servidor de IA.' });
  }
}
