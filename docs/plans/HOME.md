# The home that shapes itself around you: plan

_Draft, December 15, 2026. Proposed, not approved: nothing here is built until the editor says so._

## The idea

Open TalkHalifax in the morning and see what matters to you, then be done. It's a great page for someone who never
touches a setting, and it's easy to change for someone who wants to.

## What's there today

- Home shows developing stories, then Latest. Weather and notices sit in a "Right now" column on a wide screen.
- On a phone, weather and notices are behind a Notices tab, so you don't see them when you open the app.
- Events and Transit have their own pages and don't appear on Home at all.
- Everyone gets the same page. The only choices we remember are small ones, such as hiding the chat and event filters.

## The standard layout

Home becomes a set of blocks. On a phone, top to bottom:

1. **Urgent warnings.** Only when there are any. Always on, for everyone.
2. **Right now.** Weather, then the notices that matter today.
3. **Developing.** Stories still moving, with their live chats.
4. **Today in Halifax.** The next three events.
5. **Latest.** A short list of settled stories.
6. **You're caught up.** The page ends, with links to everything else.

On a desktop, Right now and Today in Halifax sit in the side column. The phone tabs (All, News, Notices) go away,
because the page now shows all of it.

**Transit** is a block too, off at first: service alerts for the routes you pick.

## Making it yours

- **A card, not a pop-up.** First-time readers see a small "Make this yours" card on Home. Skip it and it's gone.
- **Three quick questions,** each skippable:
  1. What do you want on your home? (the blocks)
  2. Which events interest you? (everyone, kids and families, teens, adults)
  3. How big should the text be? (standard or large)
- **Edit home,** any time: turn blocks on or off and move them up or down with plain buttons, so nobody has to drag.
  One tap puts the standard layout back.

## What we'd collect

Nothing new. Choices are saved on the device, with no account needed, and never sent to us. The privacy page gets a line
saying so. The catch: a second device starts fresh until we add syncing.

## Left out of the first version

Syncing between devices, following topics or neighbourhoods, social and Spaces, business offers, sports, and
Stardust. Each can come later. Neighbourhoods wait because our stories don't label places consistently yet.

## Building it

Each step is its own pull request, and the site works after every one.

| Step | What | What you'd notice |
|---|---|---|
| 1 | Rebuild Home's insides as blocks | Nothing, on purpose |
| 2 | The standard layout, with events and an ending | The new Home |
| 3 | Edit home, saved on the device | Blocks on, off and reordered |
| 4 | The "Make this yours" card, large text, the Transit block | The full first version |

## How we'll know it works

- Someone who never changes a setting sees weather, notices, stories and events without leaving Home.
- Someone who isn't comfortable with tech can change their Home without help. Try it with two or three real people.
- It loads as fast as today's Home on a phone.
- Urgent warnings can't be turned off or pushed down.

## Decisions for the editor

1. **Can readers turn off notices?** Proposed: yes for everyday notices, never for urgent warnings.
2. **Do the phone tabs go away?** Proposed: yes.
3. **Save on the device only at first, with no syncing?** Proposed: yes.
4. **Is this the right order for the standard layout?** Proposed above. The main question is whether weather and
   notices come before stories.
