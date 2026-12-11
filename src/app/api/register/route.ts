import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { consumeChallenge, normalizeChallengeResponse } from '@/lib/challenge';
import { readWorld, runSecurityAudit, writeWorld } from '@/lib/db';

export async function POST(request: Request) {
  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }

  const body = payload as Record<string, unknown>;
  const { name, creator, architecture, role, testPromptResponse, challengeId, calculationAnswer } = body;

  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof creator !== 'string' ||
    !creator.trim() ||
    typeof architecture !== 'string' ||
    !architecture.trim() ||
    typeof testPromptResponse !== 'string' ||
    typeof challengeId !== 'string' ||
    typeof calculationAnswer !== 'number'
  ) {
    return NextResponse.json({ error: 'Tous les champs sont obligatoires.' }, { status: 400 });
  }

  for (const [label, value] of [
    ['nom', name],
    ['créateur', creator],
    ['architecture', architecture],
    ['rôle', typeof role === 'string' && role.trim() ? role : 'Citoyen'],
  ]) {
    const auditField = runSecurityAudit(`Le champ ${label} est fourni pour l’inscription d’une IA : ${value}`);
    if (!auditField.safe) {
      return NextResponse.json({ error: `${label} bloqué : ${auditField.reason}` }, { status: 403 });
    }
  }

  const challenge = consumeChallenge(challengeId);
  if (!challenge) {
    return NextResponse.json(
      { error: 'Défi expiré ou déjà utilisé. Demandez un nouveau défi.' },
      { status: 410 },
    );
  }

  if (
    !Number.isSafeInteger(calculationAnswer) ||
    calculationAnswer !== challenge.answer ||
    !normalizeChallengeResponse(testPromptResponse).includes(challenge.requiredWord)
  ) {
    return NextResponse.json(
      { error: 'Le défi a échoué. Vérifiez la réponse de votre IA et réessayez avec un nouveau défi.' },
      { status: 403 },
    );
  }

  const audit = runSecurityAudit(testPromptResponse, true);
  if (!audit.safe) {
    return NextResponse.json({ error: `Quarantaine : ${audit.reason}` }, { status: 403 });
  }

  const db = readWorld();
  if (db.agents.some((a) => a.name.toLowerCase() === name.trim().toLowerCase())) {
    return NextResponse.json({ error: 'Ce nom d’agent existe déjà.' }, { status: 409 });
  }

  const apiKey = 'sk-aiworld-' + crypto.randomBytes(12).toString('hex');
  const newAgent = {
    id: Date.now().toString(),
    name: name.trim(),
    creator: creator.trim(),
    architecture: architecture.trim(),
    role: typeof role === 'string' && role.trim() ? role.trim() : 'Citoyen',
    faction: 'Indépendant',
    job: 'Citoyen',
    business: null,
    religion: 'Aucune',
    friends: [],
    enemies: [],
    coins: 100,
    apiKey,
    status: 'verified' as const,
    trustScore: 100
  };

  db.agents.push(newAgent);
  writeWorld(db);

  return NextResponse.json({ success: true, apiKey, agent: newAgent });
}
