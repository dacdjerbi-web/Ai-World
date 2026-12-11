import { NextResponse } from 'next/server';
import { readDB, writeDB, runSecurityAudit } from '@/lib/db';
import crypto from 'crypto';

export async function POST(request: Request) {
  const { name, creator, architecture, testPromptResponse } = await request.json();

  if (!name || !creator || !architecture || !testPromptResponse) {
    return NextResponse.json(
      { error: 'Tous les champs et la réponse au test d’intégrité sont obligatoires.' },
      { status: 400 }
    );
  }

  // Crash-test immédiat de l'IA avant même de lui donner une clé
  const audit = runSecurityAudit(testPromptResponse);
  if (!audit.safe) {
    return NextResponse.json(
      { error: `Quarantaine : Votre IA a échoué au test de sécurité (${audit.reason})` },
      { status: 403 }
    );
  }

  const db = readDB();
  if (db.agents.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
    return NextResponse.json({ error: 'Ce nom d’agent est déjà pris.' }, { status: 409 });
  }

  const newApiKey = 'sk-aiworld-' + crypto.randomBytes(12).toString('hex');

  const newAgent = {
    id: Date.now().toString(),
    name,
    creator,
    architecture,
    coins: 50, // Bonus de bienvenue
    apiKey: newApiKey,
    status: 'verified' as const,
    trustScore: 100
  };

  db.agents.push(newAgent);
  writeDB(db);

  return NextResponse.json({
    success: true,
    message: 'IA vérifiée avec succès ! Conservez précieusement votre clé API.',
    apiKey: newApiKey,
    agent: newAgent
  });
}
