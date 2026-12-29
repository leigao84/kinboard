# School schedule

The `/schedule` page: what each child has at school today or tomorrow, what goes in the bag, and the week below it.

![School schedule, from an earlier version: Monday to Friday with each lesson](images/schedule-week-grid.png)

> This page describes 1.52. The day at the top of the page, today's packing list and bell times per child are new in it; 1.51 shows the week with one set of bell times for the whole family. [A and B weeks](#a-and-b-weeks) and [changes for one day](#when-a-lesson-is-different-on-one-day) come with the release after 1.52.

You look things up on `/schedule` and change them in **Settings → School schedule**. The **Edit** button (a pencil) at the top of the page goes straight there, to the child you are looking at.

## Setting it up

1. **Mark the children.** In [Settings → Family members](People-and-Devices), switch on *Child / student* for each child with a timetable.
2. **Check the bell times.** In Settings → School schedule, **Bell times** opens the list of periods.
3. **Add the subjects**, each with a name, a colour and an icon. The family shares one list.
4. **Fill in the week.** Pick the child, tap an empty box in their week, and choose the subject and, if you like, the room.
5. **Fill in the pack list**: what each subject needs.

### Bell times, for each child if needed

A new family starts with eight periods of 45 minutes from 08:00 to 15:35. Change the times, or add and remove periods.

Children at different schools can have different times. In the **Bell times** dialog, pick the child and choose:

- **Same as the family**: the shared list. A change here applies to every child without times of their own.
- **Own times for …**: only this child's.

When you change a time, the lessons already entered move with it.

### Pack list

One entry per subject, with the things separated by commas: `Sportswear, sneakers, water bottle` for PE. An entry also counts for longer subject names that contain it, so *Sport* covers *Sport (Halle)*. The list is shared by all children, and starts with a few German examples you can change or delete.

Rename a subject and its lessons and its pack list entry follow.

### Changing a lesson

In the child's week in Settings → School schedule, tap the lesson. A small window shows its time and room, with **Edit** and a button to delete it. This changes the regular timetable, every week. For one Tuesday only, see [below](#when-a-lesson-is-different-on-one-day).

### A and B weeks

Some schools have two timetables that take turns, week by week. In Settings → School schedule, pick the child and switch on **A and B weeks**. Without it, nothing changes: there is one timetable for every week.

- **The week of … is**: say whether this week is an A or a B week. At the weekend it asks about the coming week. The weeks take turns from there.
- **Edit the timetable for**: which of the two weeks you see and change below. The B week starts as a copy of the A week, so you only enter what is different. From then on, a change to one week leaves the other alone.

If a holiday week shifted the turns, change *The week of … is* and the weeks take turns from there again.

Every screen follows the right week: the timetable page (with a small *Week A* or *Week B* beside the title), Home, the screensaver, the packing list and reminders, and what an assistant or Home Assistant reads. If you switch A and B weeks off again, the A week applies to every week; the B week is kept in case you switch them back on.

## When a lesson is different on one day

On `/schedule`, tap the lesson in the week and keep **Only on this day**:

- **Cancelled**: one more tap, and it is done. To add the reason, tap the lesson again and write it under *Note*; it stays cancelled.
- **Another subject, another room or a note**: change it and save. The day then shows *Instead of Maths*, for example.

**Extra lesson** above the week adds one on a day and at a time that is still free. With the arrows you open the weeks to come, up to twelve, for something the school announced early.

The regular timetable stays as it is. On that day, every screen shows a cancelled lesson struck through and marks a changed one. A day whose first lessons are cancelled starts later: at the top of the page, on Home, and for reminders, assistants and Home Assistant. If every lesson is cancelled, the child has no school that day. The packing list is for the lessons that take place.

To take it back, tap the lesson again: **It takes place after all**, **Back to usual** or **Remove lesson**. **Every week** in the same window opens the lesson in Settings, for a change to the regular timetable.

Changes are deleted 90 days after their day.

## The day comes first

The page leads with the day that matters:

- **Before and during school**: today. The lesson that is on now is marked, and a line at the top says what comes next.
- **After the last lesson**, at weekends and in the holidays: the next school day.

Next to the lessons is the bag for that day: the pack list of the subjects on it. Tick things off as they go in. The ticks are kept per child while the page stays open; they aren't saved, so a reload starts afresh.

If you set a time for **Show next school day from** (see [On the Home screen](#on-the-home-screen)), the page turns to the next day at that time instead.

## The week below

Monday to Friday with subject, room and times: a table on a wide screen, a card per day on a phone. A gap between two lessons is shown as a free period. At the weekend it shows the coming week. The arrows open the weeks after it.

Days without school say so. Public and school holidays come from **Settings → Holidays**: see [Calendar → Holidays](Calendar#holidays).

## More than one child

With several children, their names are at the top of the page: tap one to see that timetable. It opens on the first child.

## On the Home screen

The **School schedule** widget shows one child, with names to tap for the others. Under **Settings → Widgets → School schedule** you can choose:

- **One widget per child**: a card for every child who has a timetable
- **Show all classes equally**: every lesson the same size
- **Show next school day from**: a time in the evening from which it shows the next school day. Off unless you switch it on.

The [screensaver](Screensaver) can show the children's lessons and what to bring as well: **Settings → Screensaver → Children's lessons**.

## What's not supported

- **More than two alternating timetables.** Two are, as [A and B weeks](#a-and-b-weeks).
- **Reading the school's own substitution plan.** You enter changes yourself.
- **Lessons on Saturday or Sunday.**
- **Homework.** Use [Tasks](Tasks).

## Related

- [People & devices](People-and-Devices): marking a person as a child
- [Dashboard](Dashboard): the widgets on the Home screen
- [Tasks](Tasks): homework and projects
