package app.starter.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import app.starter.R
import app.starter.core.Item
import app.starter.core.addItem
import app.starter.core.openCount
import app.starter.core.removeItem
import app.starter.core.toggleItem

/** The one screen: a small list. Replace it with your app; keep the logic in `core`. */
@Composable
fun AppScreen() {
    MaterialTheme {
        Surface(modifier = Modifier.fillMaxSize()) {
            // State lives in the screen only (starter): a restart of the process starts with an empty list. Persistence is the first task for the factory.
            var items by remember { mutableStateOf(emptyList<Item>()) }
            var draft by rememberSaveable { mutableStateOf("") }
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.app_name), style = MaterialTheme.typography.headlineMedium)
                Text(stringResource(R.string.open_count, openCount(items)))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = draft,
                        onValueChange = { draft = it },
                        label = { Text(stringResource(R.string.new_item)) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    Button(onClick = { items = addItem(items, draft); draft = "" }) { Text(stringResource(R.string.add)) }
                }
                LazyColumn(modifier = Modifier.fillMaxWidth()) {
                    items(items, key = { it.id }) { item ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(checked = item.done, onCheckedChange = { items = toggleItem(items, item.id) })
                            Text(item.text, modifier = Modifier.weight(1f))
                            TextButton(onClick = { items = removeItem(items, item.id) }) { Text(stringResource(R.string.remove)) }
                        }
                    }
                }
            }
        }
    }
}
