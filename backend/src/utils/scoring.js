/**
 * Pure scoring logic — the single source of truth for points.
 * Used both for per-round bonuses and for the final leaderboard,
 * so the numbers shown after each round always match the final result.
 */

const POINTS_CORRECT = 1 // guessed the truth
const POINTS_FIRST   = 2 // "Detective of the Round" — first correct guesser in a round
const POINTS_STREAK  = 1 // extra point on a streak of 3+ correct guesses

/**
 * @param {string[]} order   round authors in play order (only rounds to count)
 * @param {Array<{id:number, voter:string, round_author:string, is_truth:number|boolean}>} votes
 * @param {string[]} players nicknames that should appear with 0 points
 * @returns {{ scores: Record<string, number>, rounds: Array<{author:string, bonuses:Record<string, object|null>}> }}
 */
function computeScores(order, votes, players = []) {
  const scores  = {}
  const streaks = {}
  const rounds  = []

  for (const nick of players) scores[nick] = 0

  for (const author of order) {
    const roundVotes = votes
      .filter(v => v.round_author === author)
      .sort((a, b) => a.id - b.id)

    let firstGiven = false
    const bonuses  = {}

    for (const v of roundVotes) {
      if (!v.is_truth) {
        streaks[v.voter] = 0
        bonuses[v.voter] = null
        continue
      }
      const streak      = (streaks[v.voter] ?? 0) + 1
      streaks[v.voter]  = streak
      const isFirst     = !firstGiven
      firstGiven        = true
      const streakBonus = streak >= 3
      const points      = (isFirst ? POINTS_FIRST : POINTS_CORRECT) + (streakBonus ? POINTS_STREAK : 0)

      scores[v.voter]  = (scores[v.voter] ?? 0) + points
      bonuses[v.voter] = { points, isFirst, streak, streakBonus }
    }

    rounds.push({ author, bonuses })
  }

  return { scores, rounds }
}

function scoresToList(scores) {
  return Object.entries(scores)
    .map(([nickname, score]) => ({ nickname, score }))
    .sort((a, b) => b.score - a.score)
}

module.exports = { computeScores, scoresToList, POINTS_CORRECT, POINTS_FIRST, POINTS_STREAK }
