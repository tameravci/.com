---
title: "A Tale of Automation in the Green Card Journey"
slug: "uscis-green-card-case-tracker-bot-a-tale-of-automation-in-the-immigration-journey"
date: 2023-09-01
description: "The road to obtaining a green card in the United States is not for the faint of heart. We’ve all heard of the complexities that come with it. My best friend..."
tags: ["engineering"]
---

The road to obtaining a green card in the United States is not for the faint of heart. We’ve all heard of the complexities that come with it. My best friend Adnan delved into this intricate process in great detail on his LinkedIn page. If you're even remotely curious about what it entails, I highly recommend checking out his insightful article:

[The US Green Card Process Fully Explained](https://www.linkedin.com/pulse/us-green-card-process-fully-explained-adnan-basrai/)

Today, though, I won't be diving into the immigration challenges. You see, I had a stroke of luck that took me from an F1 visa to a green card, but that's a tale for a different blog post.

![](img-01.webp)

What I want to share with you today is how I came to Adnan's aid in tracking his green card case. It's something I wish I had done for my own case, but alas, time slipped away from me. Adnan embarked on this journey during the tumultuous times of the COVID-19 pandemic, and as a result, his case stretched on longer than anticipated, leading to mounting frustration. At one point, he even contemplated leaving the U.S. and abandoning his application, driven by the agonizingly slow pace and the scarcity of updates. In a surprising turn of events, he actually paid a visit to a USCIS office, which, funnily enough, yielded some progress.

So, there I was, pondering how I could lend a helping hand. I realized that I may not have connections with influential congressmen or women, but I did possess a unique skill: coding. My mission? To spare Adnan the constant hassle of checking his case status manually. The plan was simple enough: build a bot to do it for him. After all, it had to be easier than trying to get a hold of the President, right?

I rolled up my sleeves and dived into writing code. I configured the bot to visit the USCIS website every six hours, checking it a total of four times a day. Adnan had three cases in progress, which meant the bot made about 12 hits daily. Seemed reasonable enough, and I wasn't eager to get my IP address banned!

I opted to keep my architecture straightforward, and here's what I came up with:

1. Curl the USCIS website to retrieve the HTML response. Unfortunately, there's no API available for fetching the status.
2. Grep the HTML file for the last known "Status update." For instance, if the status update for his case was "Case was received," that's what we looked for.
3. If the last known update still existed on the page, we concluded that there were no new updates on his case. The bot would then send a text message, along with a mood-lifting meme. A win-win situation, even if there was no news to report.
4. If the last known update wasn't found on the page, we concluded that there was a new update, and an SMS/email was dispatched.
    
    ![](img-02.webp)
    

Implementing the SMS/email part was relatively straightforward. I simply published to an AWS SNS endpoint, to which I had subscribed my friend's phone number. The rest was a matter of scheduling the script's execution every six hours with crontab.

```bash
0 */3 * * * /bin/bash /home/pi/adnan_project/test.sh
```

Of course, after each bit of progress on Adnan's case, I would manually update the last known status in the code - which was okay because updates were rare anyways. For those of you curious about where we fetched those random memes from, here's the secret source: [**https://meme-api.com/gimme**](https://meme-api.com/gimme).

In the end, this bot proved to be a lifeline for Adnan during his green card journey. It's a testament to how technology can ease the burdens of a challenging process, and it certainly made his immigration odyssey a little more bearable.

Example update:

*Sadly no updates on the USCIS cases today but dont you worry, here's a random meme instead: [https://i.redd.it/i5zgzjk69ft81.gif](https://i.redd.it/i5zgzjk69ft81.gif)*

Here’s the full code (note that he had three cases with different updates on them):

[https://gist.github.com/tameravci/0bd5c6bee07a04bd055fa01b331ac7d3](https://gist.github.com/tameravci/0bd5c6bee07a04bd055fa01b331ac7d3)
