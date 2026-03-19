# Phase 2.9

I have set the branch to a phase 2.9. I'd like to introduce some QoL wins before getting into the hefty task of Phase 3. Ideally, I will be using allUrBase to develop the rest of allUrBase and my other projects. So there are a couple key usability things we can address.

- COMMAND PALETTE
  - Nuxt UI based full featured command palette build with scalability in mind
  - Exposes app actions and displays their keyboard shortcuts if available
  - Ctrl + P is just a file look up
  - Ctrl + Shift + P searches through commands
  - '>' can be used to turn ctrl + p into command search!
- OLLAMA INTEGRATION
  - How can we use my local ollama instance and its various models to do auxiliary things around the app? (Insights mode, terminal tab naming, etc)
  - Provide some ideas!
- TERMINAL UI POLISH
  - X padding - terminal text is too crowded
  - Terminals open in partial height and only adjust when the tab is swapped and come back to - they should just be full height always
  - Split terminals into up to 3 splits, each with own terminal tabs
  - Ollama to generate contextual terminal tab names - PowerShell over and over makes it impossible to keep track of them. It would be cool if the tabs could say PS - Claude, or even the workstream and task its working on, etc - ollama might be able to assist?
- INSIGHTS MODE
  - There is a button in the explorer panel header already
  - Clicking it should open a Nuxt UI popover with a prompt input and submission button; additionally a dropdown with saved Views to open instead
  - the prompt will hit local llm and attempt to provide insights or filter the explorer view on the prompts request if possible - doing so will create a View which the llm will name curtly and save for later access; the insight button should become a trash icon to delete the view or an X to close it and return to normal file explorer

Before we get Notion ready, please provide your analysis of the current codebase against these ideas and be sure to provide plenty of additional ideas for Ollama integrations. Give me a full analysis and your approach to tackling these.  
  


&nbsp;