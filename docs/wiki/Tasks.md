# Tasks & todos

The `/todos` page: one task list for the family, with chores that repeat, take turns and earn points.

![Tasks page, from an earlier version: today's page groups the list by person or by date](images/todos-overview.png)

> This page describes 1.52. In 1.51 and earlier the page looks different, but repeating tasks, taking turns, points and the task log are there as well.

## Adding a task

**Quickly:** type into the line above the list and press Enter. The task is for nobody in particular and has no date. Tap it afterwards to add either.

**With details:** **New task** (the **+** button on a phone) opens the task sheet:

- **Title**
- **Assign to**: one person, or *Nobody*
- **Recurrence**: *One-time*, *Daily*, *Weekly*, *Every 2 weeks*, *Monthly* or *Custom days* (see [Repeating tasks](#repeating-tasks))
- **Due date**: a day, or *No date*. There is no time of day.

Under **More**:

- **Priority**: low, medium (the default) or high
- **Take turns** and **Track whether it was done**, on a repeating task
- **Task icon**: an emoji in front of the title
- **Points on completion**, once the family has a child (see [Points](#points-and-who-did-it))
- **Show under Events on Home**: tick it to pick this task for the Events widget on the Home screen: it is listed on the day it is due (a repeating task on its next day). A task with no date, or an overdue one, is listed under Today until it is done. Only the ticked tasks are listed there. **Settings → Calendar → Treat tasks as events** lists every task in the Week overview and the calendar's day list, but not in the Events widget.

Tap a task in the list to open the same sheet and change or delete it.

## Two ways to see the list

A switch above the list changes between them.

**By person** (what the page opens with): a card per person with their open tasks, and one for *Unassigned*. Completed tasks follow below.

**By date**:

| Section | What is in it |
|---|---|
| **Overdue** | The day has passed and the task isn't done |
| **Recurring due** | Repeating tasks that have come round |
| **Due today** | One-time tasks for today |
| **Upcoming** | Everything later, and tasks without a date |
| **Completed** | One-time tasks that are ticked off |

Within a section, higher priority comes first, then the earlier date; under **Overdue**, repeating tasks come before one-time ones. A person's card follows the same order: overdue first, then what is for today, then the rest. The coloured edge of a row shows its priority. The line under the page title counts what is left for today, what is overdue and what is done.

## Filters

A chip per person shows only that person's tasks. The page remembers it on this screen, so a child's tablet can always open on their own list. A task that takes turns counts for whoever's turn it is; tasks for nobody show under **All**. The **Filter** menu narrows further to open or done, and to recurring or one-time.

## Repeating tasks

Tick a repeating task and it stays where it is with a green check until it comes round again:

- **Weekly** and **every 2 weeks** count from the day it was last ticked. Take the bins out on Wednesday instead of Tuesday, and next week it is due on Wednesday. To keep it on a fixed day, use *Custom days*, *Take turns* or *Track whether it was done*.
- **Monthly** falls on the same date each month, or on the last day of a shorter month.
- **Custom days** are the weekdays you pick, such as Monday to Friday.
- Missed days don't pile up: the task is simply due.

**Take turns.** Pick the people who take part, in order. Each due day goes to the next one, whether or not the last turn was done. With Anna, Ben and Clara on a daily task, Monday is Anna's, Tuesday Ben's, Wednesday Clara's.

**Track whether it was done.** Every past due day is kept as done or not done. The row shows the last few as small circles, and the calendar shows them too.

A task with either option keeps to its calendar: it is due on its days however late the last one was ticked.

## Marking done

Tap the circle in front of a task. A one-time task moves to **Completed**, struck through; tap its check to open it again. A repeating task ticked by mistake can be taken back the same way until the end of the day (one that takes turns or is tracked, until its next due day), and its points go back too.

### Points, and who did it

A child's tasks can earn points, to spend on the rewards you set up: see [Creatures & rewards](Creatures-and-Rewards). The children's points are shown at the top of the page.

Ticking a task worth points, on the tasks page or the Tasks widget on Home, asks who did it. Tap a name, and that person gets the points: when Jonas takes Mira's turn at the dishes, Jonas earns them and his creature cheers. Whoever the task is for is listed first. Close the dialog to leave the task unticked. A parent who did it earns nobody points. A repeating task shows the name next to *Last*. Tasks without points tick in one tap. A tick from Home Assistant or an assistant doesn't ask: the points go to the assignee or to whoever's turn it was.

**More than 100 points for one task** need the settings PIN, if your family has one: for a new task, when you raise a task's points, and when you make a task with that many points repeat. The PIN is asked for when you save, counts for that task only and doesn't open Settings. Tasks that already have more keep them, also when you rename them, tick them or bring them back from the recycle bin. Change the number under **Settings → Creatures & rewards → Points per task**.

## Clearing up

Completed tasks stay until somebody deletes them; nothing removes them on its own. **Delete … done** next to **Completed** clears them all at once, after asking.

Deleted tasks, one or many, can be brought back straight away with **Undo**, and later from **Settings → Recycle bin**. The bin empties itself after 30 days unless you chose another time: see [Recycle bin](Recycle-Bin).

## The task log

**Settings → Data & safety → Task log** lists every tick and un-tick: when, on which screen, and whose turn it was. It also lists tasks that were created, edited, deleted or restored. Entries are kept for 90 days; you can choose 30 days, a year or for good. How each day of a repeating task ended (done or missed) is kept just as long. After that the calendar no longer shows it. Points stay.

## Reminders

Two kinds of push message, switched on per device in [Settings → Notifications](Notifications):

1. **New tasks**: when a task is added, with the name of the person it is for. It goes to every other device that has this switched on, not only to that person's. Handing an existing task to somebody else sends nothing.
2. **Daily reminder**: once a day, what is due today or overdue. It goes out at 08:00 in the family's time zone (Settings → Language).

Neither arrives during a device's quiet hours.

## What's not supported

- **Sub-tasks.** One level only.
- **A reminder at a time of day** ("at 5 PM today"). Use a [timer](Timers) or a calendar event.
- **Task templates.**

## Related

- [Notifications](Notifications): push setup
- [Dashboard](Dashboard): the Tasks widget on the Home screen
- [Creatures & rewards](Creatures-and-Rewards): what points are for
- [Recycle bin](Recycle-Bin): getting a deleted task back
