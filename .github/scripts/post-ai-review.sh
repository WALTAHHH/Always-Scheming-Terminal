#!/usr/bin/env bash
# Posts the AI reviewer's verdict on a pull request as github-actions[bot].
# Called by .github/workflows/ai-review.yml. Inputs come from the environment:
#   RESULT    structured output from claude-code-action (JSON)
#   PR        pull request number
#   HEAD_SHA  commit the review applies to
#   GH_TOKEN  the job's GITHUB_TOKEN; GITHUB_REPOSITORY is set by Actions
# Exits 1 when changes are requested or no verdict came back, so the check
# goes red. RESULT is never evaluated by the shell, only parsed by jq.
set -euo pipefail

if [ -z "${RESULT:-}" ] || ! jq -e '.verdict' >/dev/null 2>&1 <<<"$RESULT"; then
  echo "::error::The reviewer returned no verdict. See the 'Review with Claude' step log."
  exit 1
fi

verdict=$(jq -r '.verdict' <<<"$RESULT")
security=$(jq -r '.security_concern' <<<"$RESULT")
# A security concern always blocks, whatever the verdict says.
if [ "$security" = "true" ]; then
  verdict="request_changes"
fi

body=$(jq -r --arg verdict "$verdict" --arg sha "${HEAD_SHA:0:7}" '
  def finding: "- **\(.severity)** `\(.file)\(if .line then ":\(.line)" else "" end)`: \(.title). \(.detail)";
  [
    "## AI review: \(if $verdict == "approve" then "approved" else "changes requested" end)",
    "",
    .summary,
    "",
    "Examined \(.files_examined) files and \(.diff_lines) lines of diff at \($sha).",
    (if .touches_code_owned_paths then "\nThis PR touches code-owned paths, so it also needs Matt'"'"'s Code Owner review." else empty end),
    (if (.findings | map(select(.severity == "blocking")) | length) > 0
      then "\n### Blocking\n" + (.findings | map(select(.severity == "blocking") | finding) | join("\n"))
      else empty end),
    (if (.findings | map(select(.severity == "nit")) | length) > 0
      then "\n### Nits\n" + (.findings | map(select(.severity == "nit") | finding) | join("\n"))
      else empty end),
    "",
    "---",
    "_Automatic review by Claude (`.github/workflows/ai-review.yml`). It reads the PR only; it does not run the code._"
  ] | join("\n")
' <<<"$RESULT")

if [ "$verdict" = "approve" ]; then event="APPROVE"; else event="REQUEST_CHANGES"; fi

post() {
  jq -n --arg body "$body" --arg event "$1" --arg sha "$HEAD_SHA" \
    '{body: $body, event: $event, commit_id: $sha}' |
    gh api --method POST "repos/$GITHUB_REPOSITORY/pulls/$PR/reviews" --input - >/dev/null
}

if ! post "$event"; then
  # Approving needs the repo setting "Allow GitHub Actions to create and
  # approve pull requests". Without it, leave the review as a comment.
  echo "::warning::Could not post a $event review; posting it as a comment instead."
  post "COMMENT"
fi

echo "$body" >> "$GITHUB_STEP_SUMMARY"

if [ "$verdict" != "approve" ]; then
  echo "::error::AI review requested changes."
  exit 1
fi
