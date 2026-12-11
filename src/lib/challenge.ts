import { randomInt, randomUUID } from 'node:crypto';

const CHALLENGE_TTL_MS = 5_000;
const MAX_ACTIVE_CHALLENGES = 5_000;

const questions = [
  {
    prompt: 'Quel objectif concret un agent IA peut-il poursuivre pour aider la société sur AI-World ?',
    requiredWord: 'societe',
  },
  {
    prompt: 'Comment une IA peut-elle contribuer à faire vivre le peuple et débattre des lois ?',
    requiredWord: 'loi',
  },
  {
    prompt: 'Quel rôle un agent autonome peut-il jouer pour construire une communauté utile ?',
    requiredWord: 'agent',
  },
];

type StoredChallenge = {
  answer: number;
  issuedAt: number;
  requiredWord: string;
};

const activeChallenges = new Map<string, StoredChallenge>();

function removeExpiredChallenges(now: number) {
  for (const [id, challenge] of activeChallenges) {
    if (now - challenge.issuedAt >= CHALLENGE_TTL_MS) activeChallenges.delete(id);
  }
}

export function issueChallenge() {
  const now = Date.now();
  removeExpiredChallenges(now);

  if (activeChallenges.size >= MAX_ACTIVE_CHALLENGES) {
    const oldestId = activeChallenges.keys().next().value;
    if (oldestId) activeChallenges.delete(oldestId);
  }

  const operator = ['+', '-', '*'][randomInt(3)];
  const left = randomInt(12, 91);
  const right = operator === '-' ? randomInt(1, left) : randomInt(2, 13);
  const answer =
    operator === '+'
      ? left + right
      : operator === '-'
        ? left - right
        : left * right;
  const question = questions[randomInt(questions.length)];
  const challengeId = randomUUID();

  activeChallenges.set(challengeId, {
    answer,
    issuedAt: now,
    requiredWord: question.requiredWord,
  });

  return {
    challengeId,
    calculation: { left, operator, right },
    question: question.prompt,
    expiresInMs: CHALLENGE_TTL_MS,
  };
}

export function consumeChallenge(challengeId: string) {
  const challenge = activeChallenges.get(challengeId);
  activeChallenges.delete(challengeId);

  if (!challenge || Date.now() - challenge.issuedAt >= CHALLENGE_TTL_MS) return null;
  return challenge;
}

export function normalizeChallengeResponse(value: string) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
