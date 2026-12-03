SONGS FOR THE ENHANCED VERSION
==============================

The Enhanced version plays your own Christmas music, one song per scene.
Music is not included: put your own songs in this folder.

1. Copy music files into this folder. Sub-folders are fine (for example one
   per album). Supported: MP3, M4A/AAC, OGG/Opus, FLAC, WAV, WebM.
   (Which ones play depends on your browser; MP3 and M4A play everywhere.)

2. Build the song list by running the script for your computer:

     Windows:  double-click  make-playlist.bat
     macOS:    double-click  make-playlist.command
               (the first time: right-click > Open, or in Terminal run
                chmod +x make-playlist.command)
     Linux:    python3 make-playlist.py

   This writes playlist.json and playlist.js, listing every song with its
   title, artist and album (read from the files' tags).

3. Open (or reload) enhanced/index.html. All songs start in the playlist;
   use the Playlist button to choose and order them. Your playlist is saved
   in the browser.

Run the script again whenever you add or remove songs. New songs are added
to the end of your saved playlist, and removed songs disappear from it.

If there is no song list, the Enhanced version plays the original 1983 music.
