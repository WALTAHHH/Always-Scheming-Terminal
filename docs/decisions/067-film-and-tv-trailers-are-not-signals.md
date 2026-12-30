# 067: Film and TV trailers are not signals

Date: 2026-12-30. Matt saw a trailer for Disney's three-episode Oswald special first in the week's signals: "this top signal feels weak. a trailer for a miniseries, really?"

## Context
- The model rated the story's market impact 1 of 3 and called it minor. A major company (scale 2) and a confirmed fact (certainty 2) still made the score 0.55. Nintendo's first Zelda movie trailer scored the same a week earlier.
- Nothing in the rubric (decision 010) separated screen promotion from news about games.
- With a 36-hour half-life (decision 009), an 8-hour-old 0.55 also outranked a 38-hour-old 0.73.

## Decision
- The scoring prompt treats a trailer, teaser or first look for a film, TV series or streaming special as commentary with no listed impact. Commentary is capped at 0.35, below the 0.40 a signal needs.
- A film or TV deal, and box office or viewing results, are still news. Trailers for games are scored as before.
- The ranking does not change. Matt was offered a 72-hour half-life for This week as well and chose the trailer rule only.

## Measured
Before the change, the live prompt was run again on 60 stored stories: the Oswald story scored 0.37 this time, not 0.55, still labelled news. The model's ratings for such a story vary from run to run, so without a rule it is luck whether it becomes a signal.

## Alternatives
- A title rule like the one for store deals (decision 041): the Oswald headline does not say "trailer", so it would have missed the story that prompted this.
- Lowering the weight of company size for every story: moves all scores, for a problem seen in one kind of story.

## Consequences
- The rule depends on the model following the prompt. The admin model comparison (`scores` task) shows how stored stories score with it.
- Signals already stored keep their score and fade with age.
- A fresh minor story can still outrank a stronger one from the day before.
