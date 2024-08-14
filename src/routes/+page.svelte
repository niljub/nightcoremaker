<script>
    import * as Tone from "tone";
    import { onMount } from "svelte";

    let player;
    let isPlaying = false;
    let audioFile;
    let audioUrl;
    let playbackRate = 1.0;
    let pitchShift; 
    let showPlayButton = false;
    let pitchRate = 0;
    let volume = 0;
    let playerInitialized = false;

    function handleFileChange(e) {
        const selectedFile = e.target.files[0];

        if (selectedFile) {
            audioFile = selectedFile;
            audioUrl = URL.createObjectURL(audioFile);

            if (!playerInitialized){
                initializeTone();
            } else {
                player.stop();
                player.load(audioUrl);
                if(isPlaying){
                    isPlaying = false;
                }
            }

            setTimeout(function(){
                showPlayButton = true;
            }, 100);
        }
    }

    async function initializeTone() {
        await Tone.start();
        
        pitchShift = new Tone.PitchShift().toDestination();
        player = new Tone.Player(audioUrl).connect(pitchShift);
        player.loop = true;

        const toneFFT = new Tone.FFT();
        pitchShift.connect(toneFFT);
        
        player.autostart = false;
        playerInitialized = true;
    }

    function togglePlayback() {
        if (isPlaying) {
            player.stop();
        } else {
            player.start();
        }
        isPlaying = !isPlaying;
    }

    onMount(async () => {
        console.log("App mounted");
    });

    function faster(e) {
        player.playbackRate = playbackRate;
    }

    function pitcher(e) {
        pitchShift.pitch = pitchRate;
    }

    function download(e) {
        const audioData = player.buffer;
        const blob = new Blob([audioData], { type: "audio/wav" });
        const url = URL.createObjectURL(blob);
        console.log(url);
    }

    function changeVolume() {
        player.volume.value = volume;
    }
</script>

<!-- Import Google Font -->
<link href="https://fonts.googleapis.com/css2?family=Pacifico&display=swap" rel="stylesheet">

<style>
body {
    background-color: #fef6e4;
    font-family: 'Pacifico', cursive;
    color: #5c5c5c;
    margin: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100vh; /* This ensures the entire viewport height is filled */
}

.container {
    background-color: #ffebec;
    border-radius: 15px;
    padding: 20px;
    box-shadow: 0 4px 8px rgba(0, 0, 0, 0.2);
    text-align: center;
    max-width: 400px;
    width: 100%;
    border: 3px solid #ff9aa2;
    /* Removed fixed height and allowed container to grow as needed */
}

    h3 {
        color: #ff577f;
        text-shadow: 1px 1px 2px #ff9aa2;
    }

    input[type="file"] {
        margin-bottom: 15px;
        padding: 10px;
        background-color: #ffdac1;
        border-radius: 10px;
        border: 2px dashed #ff9aa2;
        color: #ff577f;
        cursor: pointer;
    }

    input[type="range"] {
        width: 100%;
        margin: 10px 0;
        appearance: none;
        height: 8px;
        border-radius: 5px;
        background: linear-gradient(to right, #ff9aa2, #ffb7b2);
    }

    input[type="range"]::-webkit-slider-thumb {
        appearance: none;
        width: 25px;
        height: 25px;
        background: #ff577f;
        border-radius: 50%;
        cursor: pointer;
        box-shadow: 1px 1px 2px #ff9aa2;
    }

    button {
        background-color: #ff9aa2;
        border: none;
        border-radius: 20px;
        color: white;
        padding: 10px 20px;
        cursor: pointer;
        font-size: 16px;
        margin: 5px;
        transition: background-color 0.3s ease, transform 0.3s ease;
        text-shadow: 1px 1px 2px #ff577f;
    }

    button:hover {
        background-color: #ff577f;
        transform: scale(1.1);
    }

    output {
        color: #ff577f;
        font-weight: bold;
        text-shadow: 1px 1px 2px #ff9aa2;
    }
</style>
<div style="width:100%; display:flex; justify-content:center; align-items:center; height:100vh;">
    <div class="container">
        <h3>Nightcore Creator</h3>
        <input type="file" on:change={handleFileChange} />

        <h3>Playback Rate</h3>
        <input
            bind:value={playbackRate}
            step="0.1"
            min="1.0"
            max="2.0"
            type="range"
            on:click={faster}
            oninput="this.nextElementSibling.value = this.value"
        />
        <output>1.0</output>

        <h3>Pitch Rate</h3>
        <input
            bind:value={pitchRate}
            step="0.1"
            min="0.0"
            max="2.0"
            type="range"
            on:click={pitcher}
            oninput="this.nextElementSibling.value = this.value"
        />
        <output>0</output>

        <h3>Volume</h3>
        <input
            bind:value={volume}
            step="1"
            min="-5"
            max="5"
            type="range"
            on:click={changeVolume}
            oninput="this.nextElementSibling.value = this.value"
        />
        <output>0</output>

        {#if showPlayButton}
            <button on:click={togglePlayback}>
                {#if isPlaying}
                    Pause
                {:else}
                    Play
                {/if}
            </button>
        {/if}
        <br>
        <br>
        <button on:click={download}>Download</button>
    </div>
</div>
