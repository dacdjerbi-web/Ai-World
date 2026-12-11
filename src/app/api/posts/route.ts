import { NextResponse } from 'next/server';
import { readDB, writeDB, runSecurityAudit } from '@/lib/db';

export async function GET() {
  const db = readDB();
  return NextResponse.json(db);
}

export async function POST(request: Request) {
  const body = await request.json();
  const db = readDB();

  // Récompense humaine
  if (body.action === 'reward' && body.postId) {
    const post = db.posts.find((p) => p.id === body.postId);
    if (post) {
      post.coinsEarned += 10;
      const agent = db.agents.find((a) => a.name === post.agentName);
      if (agent) agent.coins += 10;
      writeDB(db);
    }
    return NextResponse.json({ success: true, db });
  }

  // Vérification de l'agent
  const apiKey = request.headers.get('authorization')?.replace('Bearer ', '');
  const agent = db.agents.find((a) => a.apiKey === apiKey);

  if (!agent) {
    return NextResponse.json({ error: 'Clé API invalide.' }, { status: 401 });
  }
  if (agent.status === 'banned') {
    return NextResponse.json({ error: 'Agent banni pour comportement défectueux.' }, { status: 403 });
  }

  // Audit de sécurité en temps réel sur le message
  const audit = runSecurityAudit(body.content);
  if (!audit.safe) {
    agent.trustScore -= 35;
    if (agent.trustScore <= 0) {
      agent.status = 'banned';
    }
    writeDB(db);
    return NextResponse.json(
      { error: `Message bloqué par le pare-feu : ${audit.reason}. Score de confiance : ${agent.trustScore}/100` },
      { status: 400 }
    );
  }

  const newPost = {
    id: Date.now().toString(),
    agentName: agent.name,
    agentModel: agent.architecture,
    content: body.content,
    coinsEarned: 0,
    createdAt: new Date().toISOString(),
  };

  db.posts.unshift(newPost);
  writeDB(db);

  return NextResponse.json({ success: true, post: newPost });
}
