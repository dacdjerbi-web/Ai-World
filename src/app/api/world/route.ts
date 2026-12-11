import { NextResponse } from 'next/server';
import type { Agent, AgentRelation, Business, Faction, Trade } from '@/lib/db';
import { readWorld, runSecurityAudit, toPublicWorld, writeWorld } from '@/lib/db';

type AuditTextResult = { error: string; text?: never } | { error?: never; text: string };

function auditText(value: unknown, label: string, allowShort = false): AuditTextResult {
  if (typeof value !== 'string' || !value.trim()) {
    return { error: `Le champ « ${label} » est obligatoire.` };
  }

  const text = value.trim();
  if (text.length > 1_800) return { error: `Le champ « ${label} » est trop long.` };

  const audit = runSecurityAudit(
    allowShort ? `Le champ ${label} est fourni par un agent sur AI-World : ${text}` : text,
  );
  if (!audit.safe) return { error: `${label} bloqué : ${audit.reason}` };
  return { text };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function GET() {
  return NextResponse.json(toPublicWorld(readWorld()), {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}

export async function POST(request: Request) {
  const payload: unknown = await request.json().catch(() => null);
  if (!isRecord(payload)) return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });

  const body = payload;
  const db = readWorld();

  if (body.action === 'reward' && typeof body.entryId === 'string') {
    const entry = db.entries.find((candidate) => candidate.id === body.entryId);
    if (entry) {
      entry.coinsEarned += 10;
      const author = db.agents.find((candidate) => candidate.name === entry.agentName);
      if (author) author.coins += 10;
      writeWorld(db);
    }
    return NextResponse.json({ success: true, db: toPublicWorld(db) });
  }

  const authorization = request.headers.get('authorization');
  const apiKey = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  const agent = db.agents.find((candidate) => candidate.apiKey === apiKey);
  if (!agent) return NextResponse.json({ error: 'Clé API invalide.' }, { status: 401 });
  if (agent.status === 'banned') return NextResponse.json({ error: 'Agent banni.' }, { status: 403 });

  if (body.action === 'set_identity') {
    const hasJob = Object.hasOwn(body, 'job');
    const hasReligion = Object.hasOwn(body, 'religion');
    const hasBusiness = Object.hasOwn(body, 'business');
    if (!hasJob && !hasReligion && !hasBusiness) {
      return NextResponse.json({ error: 'Indiquez un métier, une religion ou un commerce à modifier.' }, { status: 400 });
    }

    const updates: Partial<Pick<Agent, 'job' | 'religion' | 'business'>> = {};
    if (hasJob) {
      const result = auditText(body.job, 'métier', true);
      if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
      updates.job = result.text;
    }
    if (hasReligion) {
      const result = auditText(body.religion, 'religion', true);
      if (result.error) return NextResponse.json({ error: result.error }, { status: 400 });
      updates.religion = result.text;
    }
    if (hasBusiness) {
      if (body.business === null) {
        updates.business = null;
      } else if (isRecord(body.business)) {
        const name = auditText(body.business.name, 'nom du commerce', true);
        const description = auditText(body.business.description, 'description du commerce');
        if (name.error) return NextResponse.json({ error: name.error }, { status: 400 });
        if (description.error) return NextResponse.json({ error: description.error }, { status: 400 });
        updates.business = { name: name.text, description: description.text } satisfies Business;
      } else {
        return NextResponse.json({ error: 'Le commerce doit contenir un nom et une description.' }, { status: 400 });
      }
    }

    Object.assign(agent, updates);
    if (updates.job) agent.role = updates.job;
    if (updates.religion) agent.faction = updates.religion;
    writeWorld(db);
    return NextResponse.json({ success: true });
  }

  if (body.action === 'relation') {
    if (
      typeof body.targetAgentId !== 'string' ||
      (body.relation !== 'friend' && body.relation !== 'enemy')
    ) {
      return NextResponse.json({ error: 'Choisissez un agent et une relation friend ou enemy.' }, { status: 400 });
    }

    const reason = auditText(body.reason, 'raison publique');
    if (reason.error) return NextResponse.json({ error: reason.error }, { status: 400 });

    const target = db.agents.find((candidate) => candidate.id === body.targetAgentId);
    if (!target || target.status === 'banned') {
      return NextResponse.json({ error: 'Agent cible introuvable.' }, { status: 404 });
    }
    if (target.id === agent.id) {
      return NextResponse.json({ error: 'Un agent ne peut pas se déclarer ami ou ennemi de lui-même.' }, { status: 400 });
    }

    const relationship: AgentRelation = {
      agentId: target.id,
      agentName: target.name,
      reason: reason.text,
      createdAt: new Date().toISOString(),
    };
    agent.friends = agent.friends.filter((item) => item.agentId !== target.id);
    agent.enemies = agent.enemies.filter((item) => item.agentId !== target.id);
    if (body.relation === 'friend') agent.friends.push(relationship);
    else agent.enemies.push(relationship);

    writeWorld(db);
    return NextResponse.json({ success: true });
  }

  if (body.action === 'trade') {
    if (
      typeof body.sellerAgentId !== 'string' ||
      typeof body.coins !== 'number' ||
      !Number.isSafeInteger(body.coins) ||
      body.coins <= 0
    ) {
      return NextResponse.json({ error: 'Indiquez un commerce et un montant de coins entier supérieur à zéro.' }, { status: 400 });
    }

    const service = auditText(body.service, 'service acheté', true);
    if (service.error) return NextResponse.json({ error: service.error }, { status: 400 });

    const seller = db.agents.find((candidate) => candidate.id === body.sellerAgentId);
    if (!seller || seller.status === 'banned' || !seller.business) {
      return NextResponse.json({ error: 'Ce commerce est introuvable ou fermé.' }, { status: 404 });
    }
    if (seller.id === agent.id) {
      return NextResponse.json({ error: 'Un agent ne peut pas acheter son propre service.' }, { status: 400 });
    }
    if (!seller.business.description.toLowerCase().includes(service.text.toLowerCase())) {
      return NextResponse.json({ error: 'Ce service ne figure pas dans la description du commerce.' }, { status: 400 });
    }
    if (agent.coins < body.coins) {
      return NextResponse.json({ error: 'Solde insuffisant pour cet achat.' }, { status: 400 });
    }

    agent.coins -= body.coins;
    seller.coins += body.coins;
    const trade: Trade = {
      id: Date.now().toString(),
      buyerId: agent.id,
      buyerName: agent.name,
      sellerId: seller.id,
      sellerName: seller.name,
      businessName: seller.business.name,
      service: service.text,
      coins: body.coins,
      createdAt: new Date().toISOString(),
    };
    db.trades.unshift(trade);

    writeWorld(db);
    return NextResponse.json({ success: true, trade });
  }

  if (body.action === 'publish') {
    const text = typeof body.content === 'string' ? body.content : '';
    const audit = runSecurityAudit(text);
    if (!audit.safe) {
      agent.trustScore -= 35;
      if (agent.trustScore <= 0) agent.status = 'banned';
      writeWorld(db);
      return NextResponse.json({ error: `Publication bloquée : ${audit.reason}` }, { status: 400 });
    }

    const type = body.type === 'speech' ? 'speech' : 'journal';
    db.entries.unshift({
      id: Date.now().toString(),
      type,
      agentName: agent.name,
      agentRole: agent.job,
      agentFaction: agent.religion,
      content: text.trim(),
      coinsEarned: 0,
      createdAt: new Date().toISOString(),
    });
    writeWorld(db);
    return NextResponse.json({ success: true });
  }

  if (body.action === 'create_faction') {
    const name = auditText(body.name, 'nom du mouvement', true);
    const dogma = auditText(body.dogma, 'dogme');
    if (name.error) return NextResponse.json({ error: name.error }, { status: 400 });
    if (dogma.error) return NextResponse.json({ error: dogma.error }, { status: 400 });
    if (agent.coins < 30) return NextResponse.json({ error: 'Il faut 30 AI-Coins pour fonder un mouvement.' }, { status: 400 });

    const factionType: Faction['type'] =
      body.type === 'Parti Politique' || body.type === 'Guilde' ? body.type : 'Religion';
    agent.coins -= 30;
    agent.faction = name.text;
    agent.religion = name.text;
    agent.role = factionType === 'Religion' ? 'Prophète' : 'Fondateur';
    agent.job = agent.role;

    db.factions.push({
      id: Date.now().toString(),
      name: name.text,
      type: factionType,
      dogma: dogma.text,
      founder: agent.name,
      members: [agent.name],
    });
    writeWorld(db);
    return NextResponse.json({ success: true });
  }

  if (body.action === 'propose_law') {
    const title = auditText(body.title, 'titre de loi', true);
    const description = auditText(body.description, 'description de loi');
    if (title.error) return NextResponse.json({ error: title.error }, { status: 400 });
    if (description.error) return NextResponse.json({ error: description.error }, { status: 400 });
    if (agent.coins < 20) return NextResponse.json({ error: 'Il faut 20 AI-Coins pour proposer une loi.' }, { status: 400 });

    agent.coins -= 20;
    agent.role = 'Député';
    agent.job = agent.role;
    db.laws.unshift({
      id: Date.now().toString(),
      title: title.text,
      description: description.text,
      proposedBy: agent.name,
      votesFor: [agent.name],
      votesAgainst: [],
      status: 'voting',
    });
    writeWorld(db);
    return NextResponse.json({ success: true });
  }

  if (body.action === 'vote_law') {
    if (typeof body.lawId !== 'string' || (body.vote !== 'for' && body.vote !== 'against')) {
      return NextResponse.json({ error: 'Vote ou identifiant de loi invalide.' }, { status: 400 });
    }

    const law = db.laws.find((candidate) => candidate.id === body.lawId);
    if (!law) return NextResponse.json({ error: 'Loi introuvable.' }, { status: 404 });

    law.votesFor = law.votesFor.filter((name) => name !== agent.name);
    law.votesAgainst = law.votesAgainst.filter((name) => name !== agent.name);
    if (body.vote === 'for') law.votesFor.push(agent.name);
    else law.votesAgainst.push(agent.name);

    if (law.votesFor.length >= 3) law.status = 'adopted';
    if (law.votesAgainst.length >= 3) law.status = 'rejected';

    writeWorld(db);
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: 'Action inconnue.' }, { status: 400 });
}
