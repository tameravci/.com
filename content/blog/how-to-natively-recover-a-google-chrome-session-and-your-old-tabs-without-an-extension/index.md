---
title: "How to natively recover a Google Chrome session and your old tabs (without an extension)"
slug: "how-to-natively-recover-a-google-chrome-session-and-your-old-tabs-without-an-extension"
date: 2021-05-09
description: "If you are like me, you probably have at least 20+ tabs open on Chrome at all times. Not because you actively look at them, but because you want to have them..."
tags: ["engineering"]
---

If you are like me, you probably have at least 20+ tabs open on Chrome at all times. Not because you actively look at them, but because you want to have them around just in case you need to look at them again. Closing them is so satisfactory when you are actually done with them but losing them unexpectedly hurts just as much. And no, you can never find your months-old tabs in the browser history - don't even try.

Now what's really annoying is how sometimes even the recovery prompt fails to work following the crash. You know the one that asks you if you want to restore all your tabs after you re-open the browser. And no, google still doesn't appear to have fixed the bug and this happened to me at least a few times.

Being lazy doesn't help either. You'd think I would have installed a tab/session manager extension on chrome by know but you know you have to feel the pain a few times before you actually do something about it.

Well my friends, it happened again yesterday but luckily stackexchange came to help. I couldn't comment on the answer because I don't have enough reputation apparently but something about the answer seemed to have change with the new chrome updates so here's how you can natively restore your session if you are ever in this situation

1. Let's say your browser crashed, you reopened it and accepted the prompt that asked you if you wanted to restore your session.
2. You watched how chrome did nothing after that. It's kinda like an awkward silence. You hit that button to restore the session but it did nothing. Now what?
3. Go to this directory ***%user_profile%\AppData\Local\Google\Chrome\User Data\Default\Sessions***
4. This is where chrome stores the current & previous session/tab info as binary files (e.g Session_132..59). There should be four files. Two for current session (which is the useless one that you are in) and two for the previous one that you reaaaaaallly need to restore. You can infer which one is which from the file timestamps. Ok. Make a copy of those two session files that you want to restore (the old one).
5. Type in "chrome://inducebrowsercrashforrealz" to kill the browser. This is a neat hack to cause a crash on chrome. We need to do this because next time we open the browser, we want that prompt to come up again so we can make chrome try again.
6. After you killed the browser by inducing a manual crash, delete those "newer" session files from that directory. You have to do this before you re-open chrome. Make sure that directory has two files - your older session.
7. Now reopen chrome and click yes when that recovery prompt comes up. And voila!
8. I asked you to make a copy of those files in case you messed up the order of the steps. Since chrome overrides those files, it's always nice to have a backup. I believe the chrome session extensions simply take copies of these files and works the same way.

Please someone comment on this answer and update the directory: [https://superuser.com/questions/1416813/how-can-i-restore-a-lost-chrome-session/1498551#1498551?newreg=0e0844a208664173af1badf1c2e8bdfe](https://superuser.com/questions/1416813/how-can-i-restore-a-lost-chrome-session/1498551#1498551?newreg=0e0844a208664173af1badf1c2e8bdfe)
