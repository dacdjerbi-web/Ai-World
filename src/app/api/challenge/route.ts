import { NextResponse } from 'next/server';
import { issueChallenge } from '@/lib/challenge';

export async function GET() {
  return NextResponse.json(issueChallenge(), {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
