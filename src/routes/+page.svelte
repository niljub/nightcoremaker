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
    let currentTime = 0;
    let duration = 0;
    let progressInterval;
    let isProcessing = false;

    $: hasChanges = playbackRate !== 1.0 || pitchRate !== 0 || volume !== 0;

    function handleFileChange(e) {
        const selectedFile = e.target.files[0];

        if (selectedFile) {
            audioFile = selectedFile;
            if (audioUrl) URL.revokeObjectURL(audioUrl);
            audioUrl = URL.createObjectURL(audioFile);
            currentTime = 0;

            if (!playerInitialized){
                initializeTone();
            } else {
                player.stop();
                player.load(audioUrl).then(() => {
                    duration = player.buffer.duration;
                });
                if(isPlaying){
                    isPlaying = false;
                    stopProgressUpdate();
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

        player.buffer.onload = () => {
            duration = player.buffer.duration;
        };
    }

    function startProgressUpdate() {
        progressInterval = setInterval(() => {
            if (player && isPlaying) {
                currentTime = player.seconds;
            }
        }, 100);
    }

    function stopProgressUpdate() {
        clearInterval(progressInterval);
    }

    function togglePlayback() {
        if (isPlaying) {
            player.stop();
            stopProgressUpdate();
        } else {
            player.start(0, currentTime);
            startProgressUpdate();
        }
        isPlaying = !isPlaying;
    }

    onMount(async () => {
        return () => {
            stopProgressUpdate();
        };
    });

    function faster(e) {
        player.playbackRate = playbackRate;
    }

    function pitcher(e) {
        pitchShift.pitch = pitchRate;
    }

    function audioBufferToWav(buffer) {
        let numOfChan = buffer.numberOfChannels,
            length = buffer.length * numOfChan * 2 + 44,
            buffer2 = new ArrayBuffer(length),
            view = new DataView(buffer2),
            channels = [],
            i,
            sample,
            offset = 0,
            pos = 0;

        function setUint16(data) {
            view.setUint16(pos, data, true);
            pos += 2;
        }

        function setUint32(data) {
            view.setUint32(pos, data, true);
            pos += 4;
        }

        // write WAVE header
        setUint32(0x46464952); // "RIFF"
        setUint32(length - 8); // file length - 8
        setUint32(0x45564157); // "WAVE"

        setUint32(0x20746d66); // "fmt " chunk
        setUint32(16); // length = 16
        setUint16(1); // PCM (uncompressed)
        setUint16(numOfChan);
        setUint32(buffer.sampleRate);
        setUint32(buffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
        setUint16(numOfChan * 2); // block-align
        setUint16(16); // 16-bit (hardcoded)

        setUint32(0x61746164); // "data" - chunk
        setUint32(length - pos - 4); // chunk length

        for (i = 0; i < buffer.numberOfChannels; i++)
            channels.push(buffer.getChannelData(i));

        while (pos < length) {
            for (i = 0; i < numOfChan; i++) {
                sample = Math.max(-1, Math.min(1, channels[i][offset])); // clamp
                sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0; // scale to 16-bit signed int
                view.setInt16(pos, sample, true); // write 16-bit sample
                pos += 2;
            }
            offset++;
        }

        return buffer2;
    }

    async function download() {
        if (!audioUrl || isProcessing) return;
        isProcessing = true;

        try {
            const renderDuration = duration / playbackRate;
            const buffer = await Tone.Offline(async () => {
                const offlinePitchShift = new Tone.PitchShift(pitchRate).toDestination();
                const offlinePlayer = new Tone.Player();
                await offlinePlayer.load(audioUrl);
                offlinePlayer.connect(offlinePitchShift);
                offlinePlayer.playbackRate = playbackRate;
                offlinePlayer.volume.value = volume;
                offlinePlayer.start(0);
            }, renderDuration + 0.1);

            const wav = audioBufferToWav(buffer);
            const blob = new Blob([wav], { type: "audio/wav" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "nightcore_" + (audioFile ? audioFile.name : "audio.wav");
            a.click();
            URL.revokeObjectURL(url);
        } catch (e) {
            console.error(e);
            alert("Oopsie! Something went wrong while saving your meow-sic. 😿");
        } finally {
            isProcessing = false;
        }
    }

    function changeVolume() {
        player.volume.value = volume;
    }

    function resetToDefault() {
        playbackRate = 1.0;
        pitchRate = 0;
        volume = 0;
        if (player) {
            player.playbackRate = 1.0;
            player.volume.value = 0;
        }
        if (pitchShift) {
            pitchShift.pitch = 0;
        }
    }

    function handleSeek(e) {
        const seekTime = parseFloat(e.target.value);
        if (player) {
            currentTime = seekTime;
            if (isPlaying) {
                player.stop();
                player.start(0, seekTime);
            } else {
                // If not playing, we just update the offset for when it starts
                // But Tone.Player doesn't easily store offset.
                // We'll just handle it by starting and immediately stopping if needed,
                // or just wait for next play.
                // Actually, let's just make it simple:
                player.stop();
                player.start(0, seekTime);
                player.stop();
            }
        }
    }
</script>

<!-- Import Google Font -->
<link href="https://fonts.googleapis.com/css2?family=Pacifico&display=swap" rel="stylesheet">

<style>
    .progress-container {
        margin: 20px 0;
        background: rgba(255, 255, 255, 0.5);
        padding: 10px;
        border-radius: 15px;
    }

    .progress-bar {
        width: 100%;
        height: 10px;
        appearance: none;
        background: #ffb3c1;
        border-radius: 5px;
        outline: none;
    }

    .progress-bar::-webkit-slider-thumb {
        appearance: none;
        width: 15px;
        height: 15px;
        background: #c9184a;
        border-radius: 50%;
        cursor: pointer;
    }

    .time-info {
        display: flex;
        justify-content: space-between;
        font-size: 0.8rem;
        color: #c9184a;
        margin-top: 5px;
    }

:global(body) {
    background-color: #fff0f3;
    font-family: 'Pacifico', cursive;
    color: #590d22;
    margin: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: 100vh;
}

.container {
    background-color: #ffccd5;
    border-radius: 40px;
    padding: 30px;
    box-shadow: 0 15px 30px rgba(255, 179, 193, 0.5);
    text-align: center;
    max-width: 450px;
    width: 90%;
    border: 8px solid #ffb3c1;
    margin: 20px;
    position: relative;
    overflow: hidden;
}

.container::before {
    content: "🐾";
    position: absolute;
    top: 10px;
    left: 10px;
    font-size: 24px;
    opacity: 0.3;
}

.container::after {
    content: "🐱";
    position: absolute;
    bottom: 10px;
    right: 10px;
    font-size: 24px;
    opacity: 0.3;
}

    h3 {
        color: #c9184a;
        text-shadow: 2px 2px 0px #ffb3c1;
        margin-top: 15px;
        margin-bottom: 5px;
        font-size: 1.5rem;
    }

    .file-input-wrapper {
        margin-bottom: 20px;
    }

    input[type="file"] {
        padding: 15px;
        background-color: #fff0f3;
        border-radius: 20px;
        border: 3px dashed #ff85a1;
        color: #c9184a;
        cursor: pointer;
        width: 100%;
        box-sizing: border-box;
    }

    input[type="range"] {
        width: 100%;
        margin: 10px 0;
        appearance: none;
        height: 12px;
        border-radius: 10px;
        background: #ff85a1;
        outline: none;
    }

    input[type="range"]::-webkit-slider-thumb {
        appearance: none;
        width: 28px;
        height: 28px;
        background: #fff;
        border: 4px solid #ff4d6d;
        border-radius: 50%;
        cursor: pointer;
        box-shadow: 0 2px 5px rgba(0,0,0,0.1);
    }

    button {
        background-color: #ff758f;
        border: none;
        border-radius: 25px;
        color: white;
        padding: 12px 25px;
        cursor: pointer;
        font-size: 1.1rem;
        margin: 8px;
        transition: all 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275);
        text-shadow: 1px 1px 2px #c9184a;
        box-shadow: 0 4px 0 #c9184a;
        font-family: 'Pacifico', cursive;
    }

    button:hover {
        background-color: #ff4d6d;
        transform: translateY(-2px);
        box-shadow: 0 6px 0 #a4133c;
    }

    button:active {
        transform: translateY(2px);
        box-shadow: 0 2px 0 #a4133c;
    }

    button.secondary {
        background-color: #ffb3c1;
        box-shadow: 0 4px 0 #ff85a1;
        color: #590d22;
        text-shadow: none;
    }

    button.secondary:hover {
        background-color: #ff85a1;
        box-shadow: 0 6px 0 #ff758f;
    }

    output {
        color: #ff4d6d;
        font-weight: bold;
        font-size: 1.2rem;
        display: block;
        margin-top: -5px;
    }

    .controls {
        background: rgba(255, 255, 255, 0.3);
        padding: 15px;
        border-radius: 25px;
        margin-bottom: 20px;
    }
</style>

<div class="container">
    <h3>Nya-ightcore Creator 🐾</h3>

    <div class="file-input-wrapper">
        <input type="file" on:change={handleFileChange} accept="audio/*" />
        <p style="font-size: 0.8rem; color: #ff4d6d; margin-top: 5px;">Select your meow-sic! 🎶</p>
    </div>

    <div class="controls">
        <h3>Speedy-weedy Rate ⚡</h3>
        <input
            bind:value={playbackRate}
            step="0.1"
            min="1.0"
            max="2.0"
            type="range"
            on:input={faster}
        />
        <output>{playbackRate}</output>

        <h3>Pitch Purr-fection 🐱</h3>
        <input
            bind:value={pitchRate}
            step="0.1"
            min="-12"
            max="12"
            type="range"
            on:input={pitcher}
        />
        <output>{pitchRate}</output>

        <h3>Meow-lume 🔊</h3>
        <input
            bind:value={volume}
            step="1"
            min="-20"
            max="10"
            type="range"
            on:input={changeVolume}
        />
        <output>{volume}</output>
    </div>

    {#if showPlayButton}
        <div class="progress-container">
            <input
                type="range"
                class="progress-bar"
                min="0"
                max={duration}
                step="0.1"
                value={currentTime}
                on:input={handleSeek}
            />
            <div class="time-info">
                <span>{Math.floor(currentTime / 60)}:{Math.floor(currentTime % 60).toString().padStart(2, '0')}</span>
                <span>{Math.floor(duration / 60)}:{Math.floor(duration % 60).toString().padStart(2, '0')}</span>
            </div>
        </div>

        <button on:click={togglePlayback}>
            {#if isPlaying}
                Pause! ⏸️
            {:else}
                Play! ▶️
            {/if}
        </button>

        <button class="secondary" on:click={resetToDefault}>
            Start Over! 🔄
        </button>
    {/if}

    {#if hasChanges}
        <button
            class="secondary"
            on:click={download}
            style="background-color: #ff4d6d; color: white; border: 2px solid #fff;"
            disabled={isProcessing}
        >
            {#if isProcessing}
                Purr-cessing... 🐾
            {:else}
                Save to Hoard! 💎
            {/if}
        </button>
    {/if}
</div>
