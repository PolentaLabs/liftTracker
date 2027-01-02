// SPDX-License-Identifier: AGPL-3.0-or-later
package io.github.lifttracker.wear

import android.os.SystemClock
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.EdgeButtonSize
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import io.github.lifttracker.core.watch.EventQueue
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/** How long the question on finishing waits for an answer. */
const val FINISH_QUESTION_MS = 6_000L

private const val QUESTION_TOP = 0.15f
private const val SAVED_TOP = 0.14f
private const val TITLE_WIDTH = 0.68f
private const val BUTTON_WIDTH = 0.6f
private val BUTTON_HEIGHT = 48.dp
private val FINISHED_TICK = 40.dp
private const val FADE_OUT_MS = 600
private const val MS_PER_MIN = 60_000L

/** An open question, asked at [askedAtElapsedMs]. */
data class FinishQuestion(
    val askedAtElapsedMs: Long,
)

/** The button that finishes sits close to where a finger just was: a tap at once does nothing. */
fun finishTakesTap(sinceShownMs: Long): Boolean = sinceShownMs >= TAP_GUARD_MS

/** Whole minutes since the start, or null when it is not known. */
fun trainedMin(
    startedMs: Long?,
    nowMs: Long,
): Long? = startedMs?.let { (nowMs - it).coerceAtLeast(0) / MS_PER_MIN }

/** The workout finished from this watch. */
data class EndedHere(
    val workoutId: String,
    /** Number of its `end` in the queue. */
    val seq: Long,
    /** Without a set done: thrown away. */
    val deleted: Boolean,
    /** Until when (`elapsedRealtime`) the phone is waited for before saying it is kept on the watch. */
    val waitUntilElapsedMs: Long,
    /** The phone has the `end`. */
    val acked: Boolean = false,
    /** What was trained, said on the screen: the sets done and the minutes (null without a start). */
    val doneSets: Int = 0,
    val trainedMin: Long? = null,
) {
    /** After [queue] dropped what the phone acknowledged. */
    fun acknowledged(queue: EventQueue): EndedHere = copy(acked = acked || queue.events.none { it.seq == seq })
}

enum class EndedScreen {
    NONE,

    /** "Workout finished": for a moment, and once the phone has it until the screen closes. */
    FINISHED,

    /** "Workout saved on the watch". */
    SAVED,
}

fun endedScreen(
    ended: EndedHere?,
    hasWorkout: Boolean,
    nowElapsedMs: Long,
): EndedScreen =
    when {
        ended == null || hasWorkout || ended.deleted -> EndedScreen.NONE
        ended.acked || nowElapsedMs < ended.waitUntilElapsedMs -> EndedScreen.FINISHED
        else -> EndedScreen.SAVED
    }

/**
 * Whether the screen closes as the workout [before] gives way to [now] (ids, null without one). Ended on the
 * phone it closes; ended here it stays until the phone has it, and a thrown away one leaves it open. One finished
 * here does not go at once ([finishedUntil]).
 */
fun closesScreen(
    before: String?,
    now: String?,
    ended: EndedHere?,
): Boolean =
    when {
        now != null -> false
        ended != null && ended.acked && !ended.deleted -> true
        else -> before != null && before != ended?.workoutId
    }

/**
 * Until when (`elapsedRealtime`) "Workout finished" stays before the screen fades and closes, of a workout finished
 * here that the phone has; null when there is nothing to say and the screen closes at once.
 */
fun finishedUntil(ended: EndedHere?): Long? = ended?.takeIf { it.acked && !it.deleted }?.waitUntilElapsedMs

/** What becomes of a screen that is saying "Workout finished" before it closes. */
enum class Farewell {
    /** Goes on being said, then fades. */
    SAYING,

    /** Another workout has started: the screen stays for it. */
    STAY,
    CLOSE,
}

/** [seen]: the app is in front and the wrist up. Unseen, there is nothing to wait or fade for. */
fun farewell(
    hasWorkout: Boolean,
    seen: Boolean,
    faded: Boolean,
): Farewell =
    when {
        hasWorkout -> Farewell.STAY
        !seen || faded -> Farewell.CLOSE
        else -> Farewell.SAYING
    }

/** The end of "Workout finished": it stays, then fades, then the screen closes. */
class Goodbye {
    var fading by mutableStateOf(false)
        private set

    /** Set once [FadesOutToClose] has reached black. */
    var faded by mutableStateOf(false)

    /**
     * Leaves it up until [untilElapsedMs], then fades it. False when another workout has started meanwhile: the
     * screen stays. With the wrist down ([ambient]) or the app left, true at once.
     */
    suspend fun say(
        untilElapsedMs: Long,
        lifecycle: Lifecycle,
        ambient: () -> Boolean,
    ): Boolean {
        faded = false
        val farewells =
            combine(
                WorkoutStatus.state,
                lifecycle.currentStateFlow,
                snapshotFlow { ambient() to faded },
            ) { state, current, (down, black) ->
                farewell(state.view != null, !down && current.isAtLeast(Lifecycle.State.STARTED), black)
            }
        var end =
            withTimeoutOrNull(untilElapsedMs - SystemClock.elapsedRealtime()) {
                farewells.first { it != Farewell.SAYING }
            }
        if (end == null) {
            fading = true
            end = farewells.first { it != Farewell.SAYING }
        }
        // Closing, it stays black.
        if (end == Farewell.STAY) fading = false
        return end == Farewell.CLOSE
    }
}

/** Fades [content] to black as [goodbye] says; in the composition, so that "animations off" is respected. */
@Composable
fun FadesOutToClose(
    goodbye: Goodbye,
    content: @Composable () -> Unit,
) {
    val shown = remember { Animatable(1f) }
    LaunchedEffect(goodbye.fading) {
        if (goodbye.fading) {
            shown.animateTo(0f, tween(FADE_OUT_MS))
            goodbye.faded = true
        } else {
            shown.snapTo(1f)
        }
    }
    Box(Modifier.fillMaxSize().background(Color.Black)) {
        Box(Modifier.fillMaxSize().graphicsLayer { alpha = shown.value }) { content() }
    }
}

/** A workout finished here, said before the screen closes. */
@Composable
fun FinishedContent(state: WorkoutScreenState) {
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val side = maxWidth
        LimitedTextSize {
            Column(
                modifier = Modifier.align(Alignment.Center),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                // The title says it.
                Icon(
                    painterResource(R.drawable.ic_check),
                    contentDescription = null,
                    modifier = Modifier.size(FINISHED_TICK),
                    tint = WearColors.ok,
                )
                Title(stringResource(R.string.finished_title), side)
                Muted(trainedText(state.doneSets, state.trainedMin), side)
            }
        }
        TopLine(state, side)
    }
}

/** "18 sets in 52 min", or without a known start only the sets. */
@Composable
private fun trainedText(
    sets: Int,
    trainedMin: Long?,
): String {
    val minutes = trainedMin?.toInt()
    return if (minutes == null) {
        pluralStringResource(R.plurals.complete_sets, sets, sets)
    } else {
        pluralStringResource(R.plurals.complete_sets_in_minutes, sets, sets, minutes)
    }
}

/** "Finish the workout?", or without a set done "Delete the workout?". "Go on" is where the check mark was. */
@Composable
fun FinishQuestionContent(
    question: FinishQuestion,
    state: WorkoutScreenState,
    onFinish: () -> Unit,
    onGoOn: () -> Unit,
) {
    val goOn by rememberUpdatedState(onGoOn)
    LaunchedEffect(question) {
        delay(FINISH_QUESTION_MS)
        goOn()
    }
    // With the screen off the delay above may not run on.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { goOn() }

    val delete = state.doneSets == 0
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val side = maxWidth
        LimitedTextSize {
            Column(
                modifier = Modifier.align(Alignment.TopCenter).padding(top = side * QUESTION_TOP),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Title(stringResource(if (delete) R.string.delete_question else R.string.finish_question), side)
                Muted(
                    if (delete) {
                        stringResource(R.string.delete_no_sets)
                    } else {
                        pluralStringResource(
                            R.plurals.finish_sets_done,
                            state.doneSets,
                            state.doneSets,
                            state.totalSets,
                        )
                    },
                    side,
                )
                Button(
                    onClick = {
                        if (finishTakesTap(SystemClock.elapsedRealtime() - question.askedAtElapsedMs)) onFinish()
                    },
                    colors =
                        ButtonDefaults.filledTonalButtonColors(
                            contentColor =
                                if (delete) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                        ),
                    modifier = Modifier.width(side * BUTTON_WIDTH).defaultMinSize(minHeight = BUTTON_HEIGHT),
                ) {
                    Text(
                        stringResource(if (delete) R.string.delete_confirm else R.string.finish_and_save),
                        modifier = Modifier.width(side * BUTTON_WIDTH),
                        textAlign = TextAlign.Center,
                        maxLines = 1,
                    )
                }
            }
        }
        EdgeButton(
            onClick = onGoOn,
            buttonSize = EdgeButtonSize.Small,
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            Text(stringResource(R.string.workout_go_on), maxLines = 1)
        }
        TopLine(state, side)
    }
}

/** Every set done, on a workout the watch can finish. The undo of the last set comes first. */
@Composable
fun BoxScope.CompleteContent(
    state: WorkoutScreenState,
    side: Dp,
    onUndo: () -> Unit,
    onFinish: () -> Unit,
) {
    Column(
        modifier = Modifier.align(Alignment.Center).offersList(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Title(stringResource(R.string.complete_all), side)
        Muted(trainedText(state.totalSets, state.trainedMin), side)
    }
    if (state.undo != UndoButton.NONE) {
        ConfirmButton(state.undo, onConfirm = {}, onUndo = onUndo)
    } else {
        GuardedEdgeButton(R.string.complete_finish, onFinish)
    }
}

/** The finished workout is on the watch only: said until the phone has it. */
@Composable
fun SavedContent(
    state: WorkoutScreenState,
    onClose: () -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
        val side = maxWidth
        LimitedTextSize {
            Column(
                modifier = Modifier.align(Alignment.TopCenter).padding(top = side * SAVED_TOP),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Title(stringResource(R.string.saved_title), side)
                Muted(stringResource(R.string.saved_text), side)
            }
        }
        GuardedEdgeButton(R.string.saved_close, onClose)
        TopLine(state, side)
    }
}

/** At the bottom; ignores taps for a moment after it appears. */
@Composable
private fun BoxScope.GuardedEdgeButton(
    label: Int,
    onClick: () -> Unit,
) {
    val shownAt by remember(label) { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    EdgeButton(
        onClick = { if (finishTakesTap(SystemClock.elapsedRealtime() - shownAt)) onClick() },
        buttonSize = EdgeButtonSize.Small,
        modifier = Modifier.align(Alignment.BottomCenter),
    ) {
        Text(stringResource(label), maxLines = 1)
    }
}

@Composable
private fun Title(
    text: String,
    side: Dp,
) {
    Text(
        text,
        modifier = Modifier.width(side * TITLE_WIDTH),
        style = MaterialTheme.typography.titleSmall,
        textAlign = TextAlign.Center,
        maxLines = 3,
    )
}

@Composable
private fun Muted(
    text: String,
    side: Dp,
) {
    Text(
        text,
        modifier = Modifier.width(side * TITLE_WIDTH),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
    )
}
